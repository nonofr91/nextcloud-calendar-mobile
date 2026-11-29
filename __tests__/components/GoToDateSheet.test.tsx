import React from 'react';
import { render as rtlRender, fireEvent } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import { GoToDateSheet } from '@/features/calendar/components/GoToDateSheet';
import i18n from '@/utils/i18n';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ThemeWrapper });

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

describe('GoToDateSheet', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the current year and selects a month in that year', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const { getByTestId } = render(
      <GoToDateSheet visible currentDate={new Date(2026, 10, 15)} onClose={onClose} onSelect={onSelect} />,
    );
    expect(getByTestId('goto-year-label').children.join('')).toBe('2026');

    fireEvent.press(getByTestId('goto-month-3'));
    expect(onSelect).toHaveBeenCalledWith(new Date(2026, 3, 1, 12, 0, 0));
    expect(onClose).toHaveBeenCalled();
  });

  it('year stepper navigates and selection follows the stepped year', () => {
    const onSelect = jest.fn();
    const { getByTestId } = render(
      <GoToDateSheet visible currentDate={new Date(2026, 10, 15)} onClose={() => {}} onSelect={onSelect} />,
    );
    fireEvent.press(getByTestId('goto-year-next'));
    expect(getByTestId('goto-year-label').children.join('')).toBe('2027');
    fireEvent.press(getByTestId('goto-year-prev'));
    fireEvent.press(getByTestId('goto-year-prev'));
    expect(getByTestId('goto-year-label').children.join('')).toBe('2025');

    fireEvent.press(getByTestId('goto-month-0'));
    expect(onSelect).toHaveBeenCalledWith(new Date(2025, 0, 1, 12, 0, 0));
  });
});
