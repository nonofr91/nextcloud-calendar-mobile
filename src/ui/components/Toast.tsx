import React, { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTheme } from 'expo-router';
import { CircleCheck, CircleAlert, Info, type LucideIcon } from 'lucide-react-native';
import Typography from './Typography';

export type ToastType = 'info' | 'success' | 'error';

const ICONS: Record<ToastType, LucideIcon> = {
  info: Info,
  success: CircleCheck,
  error: CircleAlert,
};

export interface ToastProps {
  type?: ToastType;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

/**
 * Snackbar flottant — spec Penpot « Toast » (page 01 · Components) :
 * pill inversée (inverseSurface/inverseText), radius.md, padding 12v/16h,
 * gap 12, icône 20px sémantique, action primaire bold.
 */
function Toast({ type = 'info', message, actionLabel, onAction }: ToastProps) {
  const { colors, radius, spacing } = useTheme();
  const Glyph = ICONS[type];
  const iconColor =
    type === 'success' ? colors.success : type === 'error' ? colors.danger : colors.inverseText;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.inverseSurface,
          borderRadius: radius.md,
          paddingVertical: spacing.md,
          paddingHorizontal: spacing.lg,
          gap: spacing.md,
        },
      ]}
    >
      <Glyph size={20} color={iconColor} strokeWidth={2} />
      <Typography
        variant="body2"
        weight="500"
        color={colors.inverseText}
        style={styles.label}
        numberOfLines={2}
      >
        {message}
      </Typography>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={8}
          style={({ pressed }) => [
            styles.action,
            { paddingHorizontal: spacing.xs },
            pressed && { opacity: 0.7 },
          ]}
        >
          <Typography variant="body2" weight="700" color={colors.inversePrimary}>
            {actionLabel}
          </Typography>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 6,
  },
  label: {
    flex: 1,
  },
  action: {
    paddingVertical: 2,
  },
});

export default memo(Toast);
