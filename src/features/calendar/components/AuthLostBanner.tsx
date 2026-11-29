import { Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { useTheme } from 'expo-router';
import { useAccountAuthStatus } from '@/features/account/hooks/useAccountAuthStatus';
import { Stack, Typography } from '@/ui/components';
import type { Account } from '@/types';

export function AuthLostBanner({ account }: { account: Account | null }) {
  const status = useAccountAuthStatus(account ?? undefined);
  const { colors, spacing } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  if (!account || status !== 'lost') return null;
  const label = t('calendar.authLostBanner');
  return (
    <Pressable
      onPress={() => router.push(`/(tabs)/settings/account/${account.id}`)}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID="auth-lost-banner"
    >
      <Stack direction="horizontal" vAlign="center" hAlign="center" padding={[spacing.md, spacing.xs]} backgroundColor={colors.danger}>
        <Typography variant="caption" color="light" weight="600" nowrap style={{ fontSize: 12 }}>
          {label}
        </Typography>
      </Stack>
    </Pressable>
  );
}
