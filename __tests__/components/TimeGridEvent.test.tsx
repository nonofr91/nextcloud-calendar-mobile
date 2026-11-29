import React from 'react';
import { render as rtlRender } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import { TimeGridEvent } from '@/features/calendar/components/TimeGridEvent';
import type { GridEvent } from '@/features/calendar/utils/toGridEvents';
import type { CalendarEvent } from '@/types';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

function gridEvent(uid: string, durationMin: number): GridEvent {
  const start = new Date(2026, 7, 7, 9, 0);
  const e: CalendarEvent = {
    uid, href: `/${uid}.ics`, calendarId: 'c1', accountId: 'a1',
    summary: uid,
    dtstart: start, dtend: new Date(start.getTime() + durationMin * 60000),
    allDay: false, color: '#0082c9', attendees: [], isRecurring: false,
  } as CalendarEvent;
  return { title: uid, start: e.dtstart, end: e.dtend, color: e.color, _event: e };
}

function renderEvent(ge: GridEvent) {
  return render(
    <TimeGridEvent
      event={ge}
      top="10%"
      height="10%"
      leftPct={0}
      widthPct={90}
      zIndex={1}
      hourRowHeight={60}
      onPress={() => {}}
    />,
  );
}

describe('TimeGridEvent resize grips', () => {
  it('shows top and bottom grips for events of 30 minutes or more', () => {
    const { getByTestId } = renderEvent(gridEvent('long-ev', 60));
    expect(getByTestId('event-grip-top-long-ev')).toBeTruthy();
    expect(getByTestId('event-grip-bottom-long-ev')).toBeTruthy();
  });

  it('hides grips below the 45-minute resize threshold (move-only events)', () => {
    const { queryByTestId } = renderEvent(gridEvent('half-ev', 30));
    expect(queryByTestId('event-grip-top-half-ev')).toBeNull();
    const { queryByTestId: q44 } = renderEvent(gridEvent('almost-ev', 44));
    expect(q44('event-grip-top-almost-ev')).toBeNull();
  });

  it('shows grips at exactly 45 minutes', () => {
    const { getByTestId } = renderEvent(gridEvent('exact-ev', 45));
    expect(getByTestId('event-grip-top-exact-ev')).toBeTruthy();
  });

  it('hides grips for short events without room', () => {
    const { queryByTestId } = renderEvent(gridEvent('short-ev', 15));
    expect(queryByTestId('event-grip-top-short-ev')).toBeNull();
    expect(queryByTestId('event-grip-bottom-short-ev')).toBeNull();
  });
});
