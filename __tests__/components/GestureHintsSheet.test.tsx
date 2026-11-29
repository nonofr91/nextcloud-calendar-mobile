import React from 'react';
import { render as rtlRender, fireEvent } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import { GestureHintsSheet } from '@/features/calendar/components/GestureHintsSheet';
import i18n from '@/utils/i18n';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

describe('GestureHintsSheet', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('renders the three gesture hints and acknowledges', () => {
    const onAcknowledge = jest.fn();
    const { getByTestId, getByText } = render(
      <GestureHintsSheet visible onClose={() => {}} onAcknowledge={onAcknowledge} />,
    );
    expect(getByText('Hold an event, then drag it to move it')).toBeTruthy();
    expect(getByText('Pull the top or bottom of an event to adjust its duration')).toBeTruthy();
    expect(getByText('Long-press an empty area to create an event')).toBeTruthy();

    fireEvent.press(getByTestId('gesture-hints-ok'));
    expect(onAcknowledge).toHaveBeenCalled();
  });
});
