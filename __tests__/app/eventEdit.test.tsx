import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from 'expo-router';
import { lightTheme } from '../../src/theme';
import EditEventScreen from '../../app/event/edit/[uid]';
import { useAccountStore } from '../../src/stores/accountStore';
import i18n from '../../src/utils/i18n';
import type { Account, CalendarEvent, CalendarMeta } from '../../src/types';

const account: Account = {
  id: 'acc-1',
  displayName: 'Alice',
  baseUrl: 'https://cloud.example.com',
  username: 'alice',
  appPassword: 'pw',
  davUserId: 'alice',
};

const calendar: CalendarMeta = {
  id: 'cal-1',
  accountId: 'acc-1',
  displayName: 'Personal',
  color: '#00679e',
  ctag: 'ctag-1',
  url: 'https://cloud.example.com/remote.php/dav/calendars/alice/personal/',
  slug: 'personal',
};

let mockEvent: CalendarEvent | undefined;
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockMutateAsync = jest.fn();
let capturedBeforeRemove: ((e: unknown) => void) | null = null;

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => ({ uid: 'e1' }),
  useRouter: () => ({
    push: jest.fn(),
    back: mockBack,
    replace: mockReplace,
    canGoBack: () => true,
  }),
  useNavigation: () => ({
    addListener: jest.fn((event: string, cb: (e: unknown) => void) => {
      if (event === 'beforeRemove') capturedBeforeRemove = cb;
      return jest.fn();
    }),
    dispatch: jest.fn(),
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('../../src/database/useEventByUid', () => ({
  useEventByUid: () => mockEvent,
}));

jest.mock('../../src/hooks/useAccounts', () => ({
  useAccounts: () => [account],
}));

jest.mock('../../src/hooks/useCalendars', () => ({
  useCalendars: () => ({ data: [calendar], isFetching: false }),
}));

jest.mock('../../src/features/event/hooks/useMutateEvent', () => ({
  useUpdateEvent: () => ({ mutateAsync: mockMutateAsync, isPending: false }),
}));

const event = (): CalendarEvent => ({
  id: 'row-1',
  accountId: 'acc-1',
  calendarId: 'cal-1',
  uid: 'e1',
  summary: 'Existing meeting',
  dtstart: new Date('2026-09-19T14:00:00Z'),
  dtend: new Date('2026-09-19T15:00:00Z'),
  allDay: false,
  etag: 'etag-1',
  url: 'https://cloud.example.com/e1.ics',
  isRecurring: false,
  rawIcs: '',
  dtstartUtc: 'x',
  dtendUtc: 'y',
  timezone: null,
  recurrenceId: null,
  rrule: null,
  exdates: null,
  recurrenceTimezone: null,
  sequence: null,
  createdAt: null,
  lastModified: null,
  syncToken: null,
  deleted: false,
  description: null,
  location: null,
  attendees: [],
  alarms: [],
  transp: null,
  status: null,
} as unknown as CalendarEvent);

describe('EditEventScreen submit failure', () => {
  function wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(ThemeProvider, { value: lightTheme, children });
  }

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    useAccountStore.setState({ activeAccountId: 'acc-1' });
    mockEvent = event();
    mockBack.mockClear();
    mockReplace.mockClear();
    mockMutateAsync.mockReset();
    capturedBeforeRemove = null;
  });

  it('keeps the draft and shows the error banner when the update resolves false', async () => {
    mockMutateAsync.mockResolvedValue(false);
    const { getByTestId } = render(<EditEventScreen />, { wrapper });

    fireEvent.changeText(getByTestId('event-form-title'), 'Edited title');
    fireEvent.press(getByTestId('event-form-save'));

    await waitFor(() => expect(getByTestId('event-form-submit-error')).toBeTruthy());
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    // Draft is preserved: the edited title is still in the form
    expect(getByTestId('event-form-title').props.value).toBe('Edited title');
  });

  it('navigates back only when the update resolves true', async () => {
    mockMutateAsync.mockResolvedValue(true);
    const { getByTestId, queryByTestId } = render(<EditEventScreen />, { wrapper });

    fireEvent.press(getByTestId('event-form-save'));

    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(queryByTestId('event-form-submit-error')).toBeNull();
  });

  it('does not trigger the discard guard when a dirty form is saved successfully', async () => {
    mockMutateAsync.mockResolvedValue(true);
    const { getByTestId } = render(<EditEventScreen />, { wrapper });

    fireEvent.changeText(getByTestId('event-form-title'), 'Edited title');
    fireEvent.press(getByTestId('event-form-save'));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(capturedBeforeRemove).not.toBeNull();

    const preventDefault = jest.fn();
    capturedBeforeRemove!({ preventDefault, data: { action: 'GO_BACK' } });
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it('triggers the discard guard for a dirty form that was never saved', async () => {
    const { getByTestId } = render(<EditEventScreen />, { wrapper });

    fireEvent.changeText(getByTestId('event-form-title'), 'Edited title');
    await waitFor(() => expect(capturedBeforeRemove).not.toBeNull());

    const preventDefault = jest.fn();
    capturedBeforeRemove!({ preventDefault, data: { action: 'GO_BACK' } });
    expect(preventDefault).toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });
});
