import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AccessibilityInfo, AppState, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';

import { useTheme } from 'expo-router';

import Toast, { type ToastType } from '@/ui/components/Toast';
import { useSettingsStore } from '@/stores/settingsStore';

export type ToastDismissReason = 'timeout' | 'action' | 'swipe' | 'replaced' | 'flush';

export interface ToastOptions {
  type?: ToastType;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  duration?: number;
  onDismiss?: (reason: ToastDismissReason) => void;
}

interface ToastApi {
  showToast: (options: ToastOptions) => void;
  dismissToast: () => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

const DEFAULT_DURATION = 4000;
const ACTION_DURATION = 5000;
const ANIM_IN = 200;
const ANIM_OUT = 150;
// Dégagement au-dessus de la tab bar (native ou JS) — la plupart des toasts
// apparaissent sur les écrans à onglets ; ailleurs le toast flotte un peu
// plus haut, ce qui reste visuellement acceptable.
const TAB_BAR_CLEARANCE = 72;
const SWIPE_DISMISS_PX = 32;

interface ActiveToast extends ToastOptions {
  id: number;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<ActiveToast | null>(null);
  const insets = useSafeAreaInsets();
  const { spacing } = useTheme();
  const reduceMotion = useSettingsStore((s) => s.reduceMotion);

  // gen identifie la génération de toast : toute nouvelle fenêtre l'incrémente,
  // ce qui invalide les callbacks d'animation encore en vol.
  const gen = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const currentRef = useRef<ActiveToast | null>(null);

  const translateY = useSharedValue(80);
  const opacity = useSharedValue(0);
  const dragY = useSharedValue(0);

  const clearTimer = useCallback(() => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
  }, []);

  // Fin de fenêtre synchrone — découplée de l'animation de sortie :
  // pour l'undo, la mutation est commitée/abandonnée dès que la fenêtre
  // se termine, même si un autre toast prend la place visuellement.
  const dismiss = useCallback(
    (reason: ToastDismissReason) => {
      const active = currentRef.current;
      if (!active) return;
      clearTimer();
      currentRef.current = null;
      active.onDismiss?.(reason);

      if (reason === 'replaced') {
        // Le toast remplaçant occupe déjà la place — pas d'animation de sortie.
        setCurrent(null);
        return;
      }
      const g = gen.current;
      const finish = () => {
        if (gen.current === g) setCurrent(null);
      };
      if (reduceMotion) {
        finish();
        return;
      }
      opacity.value = withTiming(0, { duration: ANIM_OUT });
      translateY.value = withTiming(80, { duration: ANIM_OUT }, (done) => {
        if (done) runOnJS(finish)();
      });
    },
    [clearTimer, reduceMotion, opacity, translateY],
  );
  const dismissRef = useRef(dismiss);
  useEffect(() => {
    dismissRef.current = dismiss;
  }, [dismiss]);
  // Point d'entrée stable pour les worklets : capturé une fois dans le
  // gesture handler, il lit dismissRef sur le thread JS — dismissRef ne
  // transite jamais par un worklet (sinon warning « modify key current »).
  const dismissFromUi = useCallback(
    (reason: ToastDismissReason) => dismissRef.current(reason),
    [],
  );

  const showToast = useCallback(
    (options: ToastOptions) => {
      // Un toast visible dont la fenêtre se termine est soldé comme 'replaced'
      // (pour l'undo : la suppression est alors définitivement commitée).
      if (currentRef.current) dismissRef.current('replaced');
      clearTimer();
      gen.current += 1;

      const toast: ActiveToast = { ...options, id: gen.current };
      currentRef.current = toast;
      dragY.value = 0;
      setCurrent(toast);

      AccessibilityInfo.announceForAccessibility(
        options.actionLabel ? `${options.message}. ${options.actionLabel}` : options.message,
      );

      if (reduceMotion) {
        opacity.value = 1;
        translateY.value = 0;
      } else {
        opacity.value = withTiming(1, { duration: ANIM_IN });
        translateY.value = withTiming(0, { duration: ANIM_IN });
      }

      const duration = options.duration ?? (options.actionLabel ? ACTION_DURATION : DEFAULT_DURATION);
      timer.current = setTimeout(() => dismissRef.current('timeout'), duration);
    },
    [clearTimer, reduceMotion, opacity, translateY, dragY],
  );

  const dismissToast = useCallback(() => dismissRef.current('swipe'), []);

  // Flush : l'app passe en arrière-plan — la fenêtre d'undo se termine
  // immédiatement pour ne pas perdre la mutation si l'app est tuée.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && currentRef.current) dismissRef.current('flush');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const api = useMemo<ToastApi>(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  const handleAction = useCallback(() => {
    const active = currentRef.current;
    if (!active) return;
    const onAction = active.onAction;
    dismissRef.current('action');
    onAction?.();
  }, []);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(8)
        .onUpdate((e) => {
          if (e.translationY > 0) dragY.value = e.translationY;
        })
        .onEnd((e) => {
          if (e.translationY > SWIPE_DISMISS_PX) {
            runOnJS(dismissFromUi)('swipe');
          } else {
            dragY.value = withTiming(0, { duration: 120 });
          }
        }),
    [dragY, dismissFromUi],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value + dragY.value }],
  }));

  return (
    <ToastContext.Provider value={api}>
      {children}
      {current ? (
        <View
          pointerEvents="box-none"
          style={[
            styles.overlay,
            {
              bottom: insets.bottom + TAB_BAR_CLEARANCE,
              left: spacing.lg,
              right: spacing.lg,
            },
          ]}
        >
          <GestureDetector gesture={pan}>
            <Animated.View style={[styles.toastWrap, animatedStyle]}>
              <Toast
                type={current.type}
                message={current.message}
                actionLabel={current.actionLabel}
                onAction={current.onAction ? handleAction : undefined}
              />
            </Animated.View>
          </GestureDetector>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    zIndex: 1000,
    elevation: 1000,
  },
  toastWrap: {
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
});
