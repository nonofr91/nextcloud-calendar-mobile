import React, { useCallback, useState } from 'react';

import type { RecurrenceEditScope } from '@/types';

import { RecurrenceScopeSheet } from '@/features/event/components/RecurrenceScopeSheet';

type ScopeRequest = {
  title: string;
  resume: (scope: RecurrenceEditScope) => void;
};

/**
 * Imperative-style recurrence scope prompt backed by the design-system sheet.
 * Keeps the ergonomics of the old Alert-based `askRecurrenceScope` (call `ask`
 * with a continuation) while rendering consistently with the rest of the app.
 */
export function useRecurrenceScopePrompt(): {
  ask: (title: string, resume: (scope: RecurrenceEditScope) => void) => void;
  sheet: React.ReactNode;
} {
  const [request, setRequest] = useState<ScopeRequest | null>(null);

  const ask = useCallback((title: string, resume: (scope: RecurrenceEditScope) => void) => {
    setRequest({ title, resume });
  }, []);

  const sheet = (
    <RecurrenceScopeSheet
      visible={request != null}
      title={request?.title ?? ''}
      onClose={() => setRequest(null)}
      onSelect={(scope) => request?.resume(scope)}
    />
  );

  return { ask, sheet };
}
