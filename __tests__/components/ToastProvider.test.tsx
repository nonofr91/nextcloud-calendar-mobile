import React, { useEffect } from 'react';
import { Text, Pressable } from 'react-native';
import { render as rtlRender, fireEvent, act } from '@testing-library/react-native';
import { ThemeWrapper } from '../helpers/theme';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider, useToast, type ToastOptions } from '@/ui/toast/ToastProvider';

function Harness({ toast, second }: { toast: ToastOptions; second?: ToastOptions }) {
  const { showToast } = useToast();
  useEffect(() => {
    showToast(toast);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <Text>harness</Text>
      {second ? (
        <Pressable testID="show-second" onPress={() => showToast(second)}>
          <Text>second</Text>
        </Pressable>
      ) : null}
    </>
  );
}

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const render = (ui: React.ReactElement) =>
  rtlRender(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
    { wrapper: ThemeWrapper },
  );

describe('ToastProvider', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('affiche le message et le libellé d\'action', () => {
    const screen = render(
      <Harness toast={{ type: 'success', message: 'Événement supprimé', actionLabel: 'Annuler', onAction: () => {} }} />,
    );
    expect(screen.getByText('Événement supprimé')).toBeTruthy();
    expect(screen.getByText('Annuler')).toBeTruthy();
  });

  it('tap sur l\'action → onAction + dismiss(\'action\')', () => {
    const onAction = jest.fn();
    const onDismiss = jest.fn();
    const screen = render(
      <Harness toast={{ message: 'X', actionLabel: 'Annuler', onAction, onDismiss }} />,
    );
    fireEvent.press(screen.getByText('Annuler'));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith('action');
  });

  it('expiration automatique → dismiss(\'timeout\')', () => {
    const onDismiss = jest.fn();
    render(<Harness toast={{ message: 'X', duration: 4000, onDismiss }} />);
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(4100);
    });
    expect(onDismiss).toHaveBeenCalledWith('timeout');
  });

  it('un nouveau toast solde l\'ancien comme \'replaced\'', () => {
    const firstDismiss = jest.fn();
    const screen = render(
      <Harness
        toast={{ message: 'Premier', onDismiss: firstDismiss }}
        second={{ message: 'Deuxième' }}
      />,
    );
    expect(screen.getByText('Premier')).toBeTruthy();
    fireEvent.press(screen.getByTestId('show-second'));
    expect(firstDismiss).toHaveBeenCalledWith('replaced');
    expect(screen.getByText('Deuxième')).toBeTruthy();
    expect(screen.queryByText('Premier')).toBeNull();
  });

  it('durée étendue avec action (5s par défaut)', () => {
    const onDismiss = jest.fn();
    render(<Harness toast={{ message: 'X', actionLabel: 'Annuler', onAction: () => {}, onDismiss }} />);
    act(() => {
      jest.advanceTimersByTime(4100);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(onDismiss).toHaveBeenCalledWith('timeout');
  });
});
