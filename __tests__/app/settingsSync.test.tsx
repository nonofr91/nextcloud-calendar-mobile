import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';

import SyncSettingsScreen from '../../app/(tabs)/settings/sync';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSyncStatusStore } from '@/services/shared/syncStatusStore';
import { ThemeWrapper } from '../helpers/theme';
import i18n from '@/utils/i18n';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn() }),
  useFocusEffect: () => {},
}));
jest.mock('expo-router/js-tabs', () => ({ useBottomTabBarHeight: () => 0 }));

describe('Sync settings page', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    useSettingsStore.setState({
      language: 'en',
      foregroundSyncIntervalMinutes: 30,
      backgroundSyncIntervalMinutes: 15,
    });
    useSyncStatusStore.setState({ lastSyncAt: null, syncFailed: false, refreshNonce: 0 });
  });

  it('shows never-synced state and interval choices', () => {
    const { getByText, getByTestId } = render(<SyncSettingsScreen />, { wrapper: ThemeWrapper });
    expect(getByText('Not synced yet')).toBeTruthy();
    expect(getByTestId('sync-settings-foreground-0')).toBeTruthy();
    expect(getByTestId('sync-settings-background-60')).toBeTruthy();
  });

  it('changes the foreground auto-refresh interval', () => {
    const { getByTestId } = render(<SyncSettingsScreen />, { wrapper: ThemeWrapper });
    fireEvent.press(getByTestId('sync-settings-foreground-0'));
    expect(useSettingsStore.getState().foregroundSyncIntervalMinutes).toBe(0);
  });

  it('changes the background sync interval', () => {
    const { getByTestId } = render(<SyncSettingsScreen />, { wrapper: ThemeWrapper });
    fireEvent.press(getByTestId('sync-settings-background-60'));
    expect(useSettingsStore.getState().backgroundSyncIntervalMinutes).toBe(60);
  });

  it('sync now button requests a refresh through the shared nonce', () => {
    const { getByTestId } = render(<SyncSettingsScreen />, { wrapper: ThemeWrapper });
    fireEvent.press(getByTestId('sync-settings-sync-now'));
    expect(useSyncStatusStore.getState().refreshNonce).toBe(1);
  });

  it('shows the relative last-sync label when a sync completed', () => {
    useSyncStatusStore.setState({ lastSyncAt: Date.now() - 5 * 60 * 1000 });
    const { getByTestId } = render(<SyncSettingsScreen />, { wrapper: ThemeWrapper });
    expect(getByTestId('sync-settings-status').props.children).toContain('5');
  });
});
