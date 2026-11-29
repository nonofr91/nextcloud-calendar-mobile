import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { EventDiscardDialog } from '@/features/event/components/EventDiscardDialog';
import { useAccounts } from '@/hooks/useAccounts';
import { useCalendars } from '@/hooks/useCalendars';
import { useCreateEvent } from '@/features/event/hooks/useMutateEvent';
import { resolveOrganizer } from '@/features/event/utils/organizer';
import { useAccountStore } from '@/stores/accountStore';
import { EventForm, type EventFormHandle } from '@/features/event/components/EventForm';
import { ViewContainer, Stack, Typography, Button, Spinner, ScreenHeader } from '@/ui/components';
import { goBackOrHome } from '@/utils/navigationGuard';
import type { CreateEventInput } from '@/types';

export default function NewEventScreen() {
  const { date } = useLocalSearchParams<{ date?: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const activeAccountId = useAccountStore((s) => s.activeAccountId);

  const accounts = useAccounts();
  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;
  const { data: calendars = [] } = useCalendars(activeAccount);

  const defaultDate = useMemo(() => (date ? new Date(date) : new Date()), [date]);

  const createMutation = useCreateEvent(activeAccount!, calendars);
  const formRef = useRef<EventFormHandle>(null);
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [formState, setFormState] = useState({ dirty: false, canSubmit: false });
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
    if (!activeAccount) return;
    setSubmitError(null);
    let ok = false;
    try {
      ok = (await createMutation.mutateAsync(input)) === true;
    } catch {
      ok = false;
    }
    if (!ok) {
      setSubmitError(t('event.errorCreateFailed'));
      return;
    }
    submittedRef.current = true;
    goBackOrHome(router);
  }

  if (!activeAccount || calendars.length === 0) {
    return (
      <ViewContainer>
        <Stack flex vAlign="center" hAlign="center">
          <Typography variant="body1" color="secondary">{t('event.loadingCalendars')}</Typography>
        </Stack>
      </ViewContainer>
    );
  }

  const { organizerEmail, organizerName } = resolveOrganizer(activeAccount);

  return (
    <ViewContainer>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.flex}>
        <ScreenHeader
          title={t('event.newEvent')}
          onBack={() => router.back()}
        />
        <EventForm
          ref={formRef}
          calendars={calendars}
          defaultDate={defaultDate}
          organizerEmail={organizerEmail}
          organizerName={organizerName}
          onSubmit={handleSubmit}
          onStateChange={handleStateChange}
          submitError={submitError}
          account={activeAccount}
        />
        <View style={[styles.bottomBar, { paddingBottom: 12 + insets.bottom }]}>
          <Button
            testID="event-form-save"
            size="large"
            title={t('event.saveEvent')}
            loading={createMutation.isPending}
            disabled={!formState.canSubmit || createMutation.isPending}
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
