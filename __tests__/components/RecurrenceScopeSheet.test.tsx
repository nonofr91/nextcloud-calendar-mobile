import React from 'react';
import { render as rtlRender, fireEvent } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import { RecurrenceScopeSheet } from '@/features/event/components/RecurrenceScopeSheet';
import { EventActionsSheet } from '@/features/event/components/EventActionsSheet';
import i18n from '@/utils/i18n';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

describe('RecurrenceScopeSheet', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('offers the three scopes and reports the choice after closing', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const { getByTestId } = render(
      <RecurrenceScopeSheet visible title="Edit event" onSelect={onSelect} onClose={onClose} />,
    );

    fireEvent.press(getByTestId('scope-this'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('this');

    fireEvent.press(getByTestId('scope-this-and-following'));
    expect(onSelect).toHaveBeenCalledWith('thisAndFollowing');

    fireEvent.press(getByTestId('scope-all'));
    expect(onSelect).toHaveBeenCalledWith('all');
  });
});

describe('EventActionsSheet', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('closes then fires duplicate and share actions', () => {
    const onDuplicate = jest.fn();
    const onShare = jest.fn();
    const onClose = jest.fn();
    const { getByTestId } = render(
      <EventActionsSheet visible onClose={onClose} onDuplicate={onDuplicate} onShare={onShare} />,
    );

    fireEvent.press(getByTestId('event-action-duplicate'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDuplicate).toHaveBeenCalledTimes(1);
    expect(onShare).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('event-action-share'));
    expect(onShare).toHaveBeenCalledTimes(1);
  });
});
