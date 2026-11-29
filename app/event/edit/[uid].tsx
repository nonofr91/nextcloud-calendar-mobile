import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { EventDiscardDialog } from '@/features/event/components/EventDiscardDialog';
import { useEventByUid } from '@/database/useEventByUid';
import { useCalendars } from '@/hooks/useCalendars';
import { useAccounts } from '@/hooks/useAccounts';
import { useUpdateEvent } from '@/features/event/hooks/useMutateEvent';
import { resolveOrganizer } from '@/features/event/utils/organizer';
import { parseRrule } from '@/features/calendar/utils/parseRrule';
import { useAccountStore } from '@/stores/accountStore';
import { EventForm, type EventFormHandle } from '@/features/event/components/EventForm';
import {
  ViewContainer, Stack, Typography, Button, Spinner, ScreenHeader,
} from '@/ui/components';
import { goBackOrHome } from '@/utils/navigationGuard';
import type { CreateEventInput, RecurrenceEditScope } from '@/types';

export default function EditEventScreen() {
  const { uid, scope: scopeParam } = useLocalSearchParams<{ uid: string; scope?: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const accounts = useAccounts();
  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;
  const { data: calendars = [] } = useCalendars(activeAccount);

  const event = useEventByUid(activeAccountId, uid);

  const eventsLoading = event === undefined;

  const scope: RecurrenceEditScope =
    scopeParam === 'this' ? 'this'
    : scopeParam === 'thisAndFollowing' ? 'thisAndFollowing'
    : 'all';

  const updateMutation = useUpdateEvent(activeAccount!, calendars);
  const formRef = useRef<EventFormHandle>(null);
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [formState, setFormState] = useState({ dirty: false, canSubmit: true });
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [discardVisible, setDiscardVisible] = useState(false);
  const dirtyRef = useRef(false);
  const submittedRef = useRef(false);
  const pendingActionRef = useRef<Parameters<typeof navigation.dispatch>[0] | null>(null);

  useEffect(() => {
    const sub = navigation.addListener('beforeRemove', (e) => {
      if (!dirtyRef.current || submittedRef.current) return;
      e.preventDefault();
      pendingActionRef.current = e.data.action;
      setDiscardVisible(true);
    });
    return sub;
  }, [navigation]);

  function handleStateChange(state: { dirty: boolean; canSubmit: boolean }) {
    dirtyRef.current = state.dirty;
    setFormState(state);
    setSubmitError((prev) => (prev && state.dirty ? null : prev));
  }

  function handleDiscardConfirm() {
    setDiscardVisible(false);
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    if (action) navigation.dispatch(action);
  }

  async function handleSubmit(input: CreateEventInput) {
    if (!activeAccount || !event) return;
    setSubmitError(null);
    let ok = false;
    try {
      ok = (await updateMutation.mutateAsync({ event, input, scope })) === true;
    } catch {
      ok = false;
    }
    if (!ok) {
      setSubmitError(t('event.errorUpdateFailed'));
      return;
    }
    submittedRef.current = true;
    goBackOrHome(router);
  }

  const isLoading = eventsLoading;

  if (isLoading || !activeAccount || calendars.length === 0) {
    return (
      <ViewContainer>
        <Stack flex vAlign="center" hAlign="center">
          <Spinner size="large" />
        </Stack>
      </ViewContainer>
    );
  }

  if (!event) {
    return (
      <ViewContainer>
        <Stack flex vAlign="center" hAlign="center" gap={16}>
          <Typography variant="body1" color="secondary">{t('event.eventNotFound')}</Typography>
          <Button variant="link" title={t('event.back')} onPress={() => goBackOrHome(router)} />
        </Stack>
      </ViewContainer>
    );
  }

  const { organizerEmail, organizerName } = resolveOrganizer(activeAccount);

  const initialValues = {
    summary: event.summary,
    calendarId: event.calendarId,
    allDay: event.allDay,
    dtstart: event.dtstart,
    dtend: event.dtend,
    description: event.description ?? '',
    location: event.location ?? '',
    attendees: event.attendees,
    alarms: event.alarms,
    rrule: parseRrule(event.rrule),
    transp: event.transp,
    status: event.status,
  };

  const scopeLabel =
    scope === 'this' ? ` (${t('event.scopeThisOccurrence')})`
    : scope === 'thisAndFollowing' ? ` (${t('event.scopeThisAndFollowing')})`
    : '';

  return (
    <ViewContainer>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.flex}>
        <ScreenHeader
          title={`${t('event.editEvent')}${scopeLabel}`}
          onBack={() => router.back()}
        />
        <EventForm
          ref={formRef}
          calendars={calendars}
          organizerEmail={organizerEmail}
          organizerName={organizerName}
          onSubmit={handleSubmit}
          onStateChange={handleStateChange}
          submitError={submitError}
          initialValues={initialValues}
          disableCalendarChange={event.isRecurring}
          account={activeAccount}
        />
        <View style={[styles.bottomBar, { paddingBottom: 12 + insets.bottom }]}>
          <Button
            testID="event-form-save"
            size="large"
            title={t('event.saveEvent')}
            loading={updateMutation.isPending}
            disabled={!formState.canSubmit || updateMutation.isPending}
            onPress={() => formRef.current?.submit()}
          />
        </View>
        <EventDiscardDialog
          visible={discardVisible}
          onKeepEditing={() => { pendingActionRef.current = null; setDiscardVisible(false); }}
          onDiscard={handleDiscardConfirm}
        />
      </SafeAreaView>
    </ViewContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bottomBar: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
});
