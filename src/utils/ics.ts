import type {Attendee, EventStatus, EventTransp, RecurrenceRule} from '@/types';
import {minutesToTrigger, NO_ALARM_PROP} from '@/features/notifications/alerts';

const PRODID = '-//Nextcloud Calendar Mobile//EN';

// RFC 5545 folding is a byte budget (75 octets/line including the leading
// space of continuations) applied to characters: a fold must never split a
// UTF-8 sequence, or TextDecoder turns the halves into U+FFFD and the text is
// corrupted on the server. We cut at the budget then back off past any
// continuation byte (10xxxxxx) so every chunk decodes cleanly.
function foldLine(line: string): string {
    const bytes = new TextEncoder().encode(line);
    if (bytes.length <= 75) return line + '\r\n';
    const isContinuation = (b: number) => (b & 0xc0) === 0x80;
    let result = '';
    let start = 0;
    let budget = 75;
    while (start < bytes.length) {
        let end = Math.min(start + budget, bytes.length);
        if (end < bytes.length) {
            while (end > start && isContinuation(bytes[end])) end--;
            if (end === start) end = Math.min(start + budget, bytes.length);
        }
        result += new TextDecoder().decode(bytes.slice(start, end));
        start = end;
        if (start < bytes.length) {
            result += '\r\n ';
            budget = 74;
        }
    }
    return result + '\r\n';
}

function esc(value: string): string {
    return value
        // Newlines of every flavour become the escaped LF of RFC 5545 — a raw
        // CR passing through would break the line structure of the file.
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/\\/g, '\\\\')
        .replace(/\n/g, '\\n')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,');
}

function utcStamp(date: Date): string {
    return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function dateStamp(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}${m}${d}`;
}

const TZ_STAMP_FMT = new Map<string, Intl.DateTimeFormat>();

function localStamp(date: Date, timezone: string): string {
    let fmt = TZ_STAMP_FMT.get(timezone);
    if (!fmt) {
        fmt = new Intl.DateTimeFormat('en-CA', {
            timeZone: timezone,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            hour12: false,
        });
        TZ_STAMP_FMT.set(timezone, fmt);
    }
    const parts = fmt.formatToParts(date);
    const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
    return `${g('year')}${g('month')}${g('day')}T${g('hour')}${g('minute')}${g('second')}`;
}

function rruleLine(rule: RecurrenceRule, allDay = false): string {
    const parts: string[] = [`FREQ=${rule.freq}`];
    if (rule.interval && rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
    if (rule.byMonth && rule.byMonth.length > 0) parts.push(`BYMONTH=${rule.byMonth.join(',')}`);
    if (rule.byWeekNo && rule.byWeekNo.length > 0) parts.push(`BYWEEKNO=${rule.byWeekNo.join(',')}`);
    if (rule.byDay && rule.byDay.length > 0) parts.push(`BYDAY=${rule.byDay.join(',')}`);
    if (rule.count) parts.push(`COUNT=${rule.count}`);
    else if (rule.until) parts.push(`UNTIL=${allDay ? dateStamp(rule.until) : utcStamp(rule.until)}`);
    return `RRULE:${parts.join(';')}`;
}

function textLines(
    summary: string,
    description: string,
    location: string,
    status?: EventStatus,
    transp?: EventTransp,
): string[] {
    return [
        `SUMMARY:${esc(summary)}`,
        ...(description ? [`DESCRIPTION:${esc(description)}`] : []),
        ...(location ? [`LOCATION:${esc(location)}`] : []),
        ...(status && status !== 'confirmed' ? [`STATUS:${status.toUpperCase()}`] : []),
        ...(transp === 'transparent' ? ['TRANSP:TRANSPARENT'] : []),
    ];
}

function alarmLines(alarms?: number[]): string[] {
    if (alarms === undefined) return [];
    if (alarms.length === 0) return [`${NO_ALARM_PROP}:TRUE`];
    return [...new Set(alarms)]
        .sort((a, b) => b - a)
        .flatMap((minutes) => [
            'BEGIN:VALARM',
            `TRIGGER:${minutesToTrigger(minutes)}`,
            'ACTION:DISPLAY',
            'DESCRIPTION:Reminder',
            'END:VALARM',
        ]);
}

const PARAM_NEEDS_QUOTE = /[,:;]/;

// RFC 5545 has no escape for a double-quote inside a param value — the only
// safe behaviour is to strip them, otherwise a crafted displayName closes the
// quoting early and injects extra parameters (e.g. CN="x";ROLE=CHAIR").
function quoteParam(value: string): string {
    const sanitized = value.replace(/"/g, '');
    return PARAM_NEEDS_QUOTE.test(sanitized) ? `"${sanitized}"` : sanitized;
}

function joinCalAddresses(values: string[]): string {
    return values.map((v) => `"${v.replace(/"/g, '')}"`).join(',');
}

function attendeeCalAddress(att: Attendee): string {
    return /^[a-z][a-z0-9+.-]*:/i.test(att.email) ? att.email : `mailto:${att.email}`;
}

function schedulingLines(name: string, email: string, attendees: Attendee[]): string[] {
    if (attendees.length === 0) return [];
    return [`ORGANIZER;CN=${quoteParam(name)}:mailto:${email}`, ...attendeeLines(attendees)];
}

function hasAttendeeParams(att: Attendee): boolean {
    return (
        att.cutype !== undefined || att.role !== undefined || att.partstat !== undefined ||
        att.rsvp !== undefined || (att.member?.length ?? 0) > 0 ||
        (att.delegatedTo?.length ?? 0) > 0 || (att.delegatedFrom?.length ?? 0) > 0 ||
        att.sentBy !== undefined || att.scheduleAgent !== undefined ||
        att.scheduleStatus !== undefined || att.scheduleForceSend !== undefined ||
        Object.keys(att.extraParams ?? {}).length > 0
    );
}

function attendeeLines(attendees: Attendee[]): string[] {
    return attendees.map((att) => {
        const cn = att.displayName ? `;CN=${quoteParam(att.displayName)}` : '';
        const value = attendeeCalAddress(att);
        if (!hasAttendeeParams(att)) {
            return `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;RSVP=TRUE;PARTSTAT=NEEDS-ACTION${cn}:${value}`;
        }
        const params: string[] = [];
        if (att.cutype) params.push(`CUTYPE=${att.cutype.toUpperCase()}`);
        if (att.member?.length) params.push(`MEMBER=${joinCalAddresses(att.member)}`);
        if (att.role) params.push(`ROLE=${att.role.toUpperCase()}`);
        if (att.partstat) params.push(`PARTSTAT=${att.partstat.toUpperCase()}`);
        if (att.rsvp !== undefined) params.push(`RSVP=${att.rsvp ? 'TRUE' : 'FALSE'}`);
        if (att.delegatedTo?.length) params.push(`DELEGATED-TO=${joinCalAddresses(att.delegatedTo)}`);
        if (att.delegatedFrom?.length) params.push(`DELEGATED-FROM=${joinCalAddresses(att.delegatedFrom)}`);
        if (att.sentBy) params.push(`SENT-BY=${joinCalAddresses([att.sentBy])}`);
        if (att.scheduleAgent) params.push(`SCHEDULE-AGENT=${att.scheduleAgent.toUpperCase()}`);
        if (att.scheduleStatus) params.push(`SCHEDULE-STATUS=${att.scheduleStatus}`);
        if (att.scheduleForceSend) params.push(`SCHEDULE-FORCE-SEND=${att.scheduleForceSend.toUpperCase()}`);
        for (const [name, values] of Object.entries(att.extraParams ?? {})) {
            const joined = (Array.isArray(values) ? values : [values]).map(quoteParam).join(',');
            params.push(`${name.toUpperCase()}=${joined}`);
        }
        return `ATTENDEE;${params.join(';')}${cn}:${value}`;
    });
}

function serialize(veventBody: string[]): string {
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        `PRODID:${PRODID}`,
        'BEGIN:VEVENT',
        ...veventBody,
        'END:VEVENT',
        'END:VCALENDAR',
    ]
        .map(foldLine)
        .join('');
}

type ExtraLines = { extraLines?: string[] };

export interface BuildIcsParams extends ExtraLines {
    uid: string;
    summary: string;
    description: string;
    location: string;
    geo?: { lat: number; lon: number };
    dtstart: Date;
    dtend: Date;
    organizerEmail: string;
    organizerName: string;
    attendees: Attendee[];
    timezone: string;
    rrule?: RecurrenceRule;
    alarms?: number[];
    sequence?: number;
    status?: EventStatus;
    transp?: EventTransp;
}

function geoLine(geo?: { lat: number; lon: number }): string[] {
    return geo ? [`GEO:${geo.lat};${geo.lon}`] : [];
}

export function buildIcs(params: BuildIcsParams): string {
    const {
        uid,
        summary,
        description,
        location,
        geo,
        dtstart,
        dtend,
        organizerEmail,
        organizerName,
        attendees,
        timezone,
        rrule,
        alarms,
        sequence = 0,
        status,
        transp,
        extraLines = []
    } = params;

    return serialize([
        `UID:${uid}`,
        `DTSTAMP:${utcStamp(new Date())}`,
        `SEQUENCE:${sequence}`,
        `DTSTART;TZID=${timezone}:${localStamp(dtstart, timezone)}`,
        `DTEND;TZID=${timezone}:${localStamp(dtend, timezone)}`,
        ...textLines(summary, description, location, status, transp),
        ...geoLine(geo),
        ...(rrule ? [rruleLine(rrule)] : []),
        ...schedulingLines(organizerName, organizerEmail, attendees),
        ...extraLines,
        ...alarmLines(alarms),
    ]);
}

export type BuildAllDayIcsParams = Omit<BuildIcsParams, 'timezone'>;

export function buildAllDayIcs(params: BuildAllDayIcsParams): string {
    const {
        uid,
        summary,
        description,
        location,
        geo,
        dtstart,
        dtend,
        organizerEmail,
        organizerName,
        attendees,
        rrule,
        alarms,
        sequence = 0,
        status,
        transp,
        extraLines = []
    } = params;
    const endExclusive = new Date(dtend.getFullYear(), dtend.getMonth(), dtend.getDate() + 1);

    return serialize([
        `UID:${uid}`,
        `DTSTAMP:${utcStamp(new Date())}`,
        `SEQUENCE:${sequence}`,
        `DTSTART;VALUE=DATE:${dateStamp(dtstart)}`,
        `DTEND;VALUE=DATE:${dateStamp(endExclusive)}`,
        ...textLines(summary, description, location, status, transp),
        ...geoLine(geo),
        ...(rrule ? [rruleLine(rrule, true)] : []),
        ...schedulingLines(organizerName, organizerEmail, attendees),
        ...extraLines,
        ...alarmLines(alarms),
    ]);
}

export function buildExceptionIcs(params: BuildIcsParams & { recurrenceId: Date; allDay?: boolean }): string {
    const {
        uid,
        summary,
        description,
        location,
        geo,
        dtstart,
        dtend,
        organizerEmail,
        organizerName,
        attendees,
        timezone,
        recurrenceId,
        allDay = false,
        alarms,
        sequence = 0,
        status,
        transp,
        extraLines = []
    } = params;
    // RECURRENCE-ID must have the master DTSTART's value type: DATE for an all-day series.
    const endExclusive = new Date(dtend.getFullYear(), dtend.getMonth(), dtend.getDate() + 1);
    const dates = allDay
        ? [
            `RECURRENCE-ID;VALUE=DATE:${dateStamp(recurrenceId)}`,
            `DTSTART;VALUE=DATE:${dateStamp(dtstart)}`,
            `DTEND;VALUE=DATE:${dateStamp(endExclusive)}`,
        ]
        : [
            `RECURRENCE-ID;TZID=${timezone}:${localStamp(recurrenceId, timezone)}`,
            `DTSTART;TZID=${timezone}:${localStamp(dtstart, timezone)}`,
            `DTEND;TZID=${timezone}:${localStamp(dtend, timezone)}`,
        ];

    return serialize([
        `UID:${uid}`,
        `DTSTAMP:${utcStamp(new Date())}`,
        `SEQUENCE:${sequence}`,
        ...dates,
        ...textLines(summary, description, location),
        ...(status ? [`STATUS:${status.toUpperCase()}`] : []),
        ...(transp ? [`TRANSP:${transp.toUpperCase()}`] : []),
        ...geoLine(geo),
        ...schedulingLines(organizerName, organizerEmail, attendees),
        ...extraLines,
        ...alarmLines(alarms),
    ]);
}

// VEVENT blocks are matched with BOTH delimiters anchored at line starts.
// The naive /BEGIN:VEVENT[\s\S]*?END:VEVENT/ terminates the block mid-line if
// user text (a DESCRIPTION note, say) merely contains the literal keyword
// "END:VEVENT" — series surgery then rewrites a truncated block and corrupts
// the resource. Real ICS structure puts delimiters at column 0; escaped user
// text never does (folded continuations start with whitespace).
const VEVENT_BLOCK_RE = /^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT/gm;

function editMasterVevent(ics: string, edit: (block: string) => string): string {
    let edited = false;
    return ics.replace(VEVENT_BLOCK_RE, (block) => {
        if (edited || /^RECURRENCE-ID[;:]/m.test(block)) return block;
        edited = true;
        return edit(block);
    });
}


/** Sets or inserts the SEQUENCE line of the master VEVENT. */
export function withIcsSequence(ics: string, sequence: number): string {
    return editMasterVevent(ics, (block) =>
        /^SEQUENCE:/m.test(block)
            ? block.replace(/^SEQUENCE:[^\r\n]*/m, `SEQUENCE:${sequence}`)
            : block.replace(/^(UID:[^\r\n]*\r?\n)/m, `$1SEQUENCE:${sequence}\r\n`));
}

export function shiftIcsDates(
    masterIcs: string,
    newStart: Date,
    newEnd: Date,
    timezone: string,
    allDay: boolean,
    sequence: number,
): string {
    const startLine = allDay
        ? `DTSTART;VALUE=DATE:${dateStamp(newStart)}`
        : `DTSTART;TZID=${timezone}:${localStamp(newStart, timezone)}`;
    const endExclusive = new Date(newEnd.getFullYear(), newEnd.getMonth(), newEnd.getDate() + 1);
    const endLine = allDay
        ? `DTEND;VALUE=DATE:${dateStamp(endExclusive)}`
        : `DTEND;TZID=${timezone}:${localStamp(newEnd, timezone)}`;

    return withIcsSequence(
        editMasterVevent(masterIcs, (block) =>
            block
                .replace(/^DTSTART[^\r\n]*/m, startLine)
                .replace(/^DTEND[^\r\n]*/m, endLine)),
        sequence,
    );
}

export function injectExdate(masterIcs: string, occurrenceDtstart: Date, timezone: string): string {
    const exdateLine = `EXDATE;TZID=${timezone}:${localStamp(occurrenceDtstart, timezone)}`;
    return editMasterVevent(masterIcs, (block) =>
        // The structural delimiter is the one terminating the block — user
        // text inside the block may carry the same literal keyword.
        block.replace(/END:VEVENT$/, `${exdateLine}\r\nEND:VEVENT`));
}

/**
 * Puts the override VEVENT of `overrideIcs` into the series resource, replacing an earlier override
 * of the same occurrence. CalDAV keeps a series and its overrides in one resource: a second
 * resource with the same UID is refused (409 no-uid-conflict).
 */
export function upsertOverride(masterIcs: string, overrideIcs: string): string {
    const override = overrideIcs.match(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT\r?\n?/m)![0];
    const recurrenceId = override.match(/^RECURRENCE-ID[^\r\n]*/m)![0];
    const kept = masterIcs.replace(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT\r?\n?/gm, (block) =>
        block.match(/^RECURRENCE-ID[^\r\n]*/m)?.[0] === recurrenceId ? '' : block);
    return kept.replace(/END:VCALENDAR\s*$/, `${override.replace(/\r?\n?$/, '\r\n')}END:VCALENDAR\r\n`);
}

function parseUntilStamp(stamp: string): Date | undefined {
    const m = stamp.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/);
    if (!m) return undefined;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
}

export function truncateRruleUntil(masterIcs: string, newUntil: Date): string {
    return editMasterVevent(masterIcs, (block) => {
        // Une troncation ne rallonge jamais la série : déjà bornée plus tôt
        // (split « cette occurrence et les suivantes »), la borne restrictive
        // est conservée — sinon la suppression réintroduirait des occurrences
        // qui appartiennent désormais à la série issue du split.
        const existing = block.match(/^RRULE:[^\r\n]*?UNTIL=(\d{8}(?:T\d{6}Z?)?)/m);
        // Série journalière (DTSTART date seule) : UNTIL est une date calendaire,
        // pas un instant. Comparer en minuit UTC la placerait avant la fin de
        // journée locale demandée à l'ouest d'UTC et laisserait survivre la
        // dernière occurrence — la comparaison se fait donc date à date et la
        // borne écrite reste date-only, conforme au type de DTSTART.
        const allDay = /^DTSTART[^:\r\n]*:\d{8}\r?$/m.test(block);
        if (allDay) {
            const stamped = existing && !existing[1].includes('T');
            if (stamped) {
                if (existing![1].slice(0, 8) <= dateStamp(newUntil)) return block;
            } else {
                const existingDate = existing ? parseUntilStamp(existing[1]) : undefined;
                if (existingDate && existingDate.getTime() <= newUntil.getTime()) return block;
            }
            return block
                .replace(/(RRULE:[^\r\n]*);(UNTIL|COUNT)=[^\r\n;]*/g, '$1')
                .replace(/(RRULE:[^\r\n]*)/, `$1;UNTIL=${dateStamp(newUntil)}`);
        }
        const existingDate = existing ? parseUntilStamp(existing[1]) : undefined;
        if (existingDate && existingDate.getTime() <= newUntil.getTime()) return block;
        return block
            .replace(/(RRULE:[^\r\n]*);(UNTIL|COUNT)=[^\r\n;]*/g, '$1')
            .replace(/(RRULE:[^\r\n]*)/, `$1;UNTIL=${utcStamp(newUntil)}`);
    });
}

export function cloneEventIcs(ics: string, newUid: string, now: Date = new Date()): string {
    const stamp = utcStamp(now);
    return ics.replace(VEVENT_BLOCK_RE, (block) =>
        block
            .replace(/^UID:[^\r\n]*(\r?\n[ \t][^\r\n]*)*/m, `UID:${newUid}`)
            .replace(/^DTSTAMP[^\r\n]*/m, `DTSTAMP:${stamp}`)
            .replace(/^SEQUENCE:[^\r\n]*/m, 'SEQUENCE:0'));
}
