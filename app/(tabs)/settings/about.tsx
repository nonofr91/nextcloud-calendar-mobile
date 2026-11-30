import { useState } from 'react';
import { Image, Linking } from 'react-native';
import Constants from 'expo-constants';
import * as Clipboard from 'expo-clipboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Bug, Copy, Check } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';

import { SettingsPage } from '@/features/settings/components/SettingsPage';
import { buildBugReportUrl, buildDiagnostics } from '@/features/settings/utils/bugReport';
import { useAccounts } from '@/hooks/useAccounts';
import { useAccountStore } from '@/stores/accountStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSyncStatusStore } from '@/services/shared/syncStatusStore';
import { Button, Icon, Stack, Typography } from '@/ui/components';

const GITHUB_URL = 'https://github.com/SoluceTechnologies/nextcloud-calendar-mobile';
const ISSUES_URL = 'https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/issues/new';

const cardOuter = { marginHorizontal: 16, marginBottom: 12 };

export default function AboutScreen() {
  const { t } = useTranslation();
  const appVersion = Constants.expoConfig?.version ?? '—';
  const accounts = useAccounts();
  const capabilities = useAccountStore((s) => s.capabilities);
  const language = useSettingsStore((s) => s.language);
  const foregroundSyncIntervalMinutes = useSettingsStore((s) => s.foregroundSyncIntervalMinutes);
  const backgroundSyncIntervalMinutes = useSettingsStore((s) => s.backgroundSyncIntervalMinutes);
  const lastSyncAt = useSyncStatusStore((s) => s.lastSyncAt);
  const [copied, setCopied] = useState(false);

  const diagnostics = () =>
    buildDiagnostics({
      accountCount: accounts.length,
      capabilities,
      lastSyncAt,
      language,
      foregroundSyncIntervalMinutes,
      backgroundSyncIntervalMinutes,
    });

  const handleReportBug = () => {
    void Linking.openURL(buildBugReportUrl(ISSUES_URL, diagnostics()));
  };

  const handleCopyDiagnostics = async () => {
    await Clipboard.setStringAsync(diagnostics());
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <SettingsPage title={t('settings.about.title')}>
      <Stack card gap={12} padding={24} hAlign="center" style={cardOuter}>
        <Image
          source={require('../../../assets/icon.png')}
          style={{ width: 72, height: 72, borderRadius: 16 }}
        />
        <Typography variant="title">{t('settings.about.name')}</Typography>
        <Typography variant="caption" color="secondary">
          {t('settings.version', { version: appVersion })}
        </Typography>
        <Typography variant="caption" color="secondary" align="center">
          {t('settings.about.description')}
        </Typography>
      </Stack>

      <Stack card gap={12} padding={16} hAlign="stretch" style={cardOuter}>
        <Button
          variant="primary"
          title={t('settings.about.github')}
          icon={<Icon size={18}><Ionicons name="logo-github" color="#fff" /></Icon>}
          onPress={() => Linking.openURL(GITHUB_URL)}
        />
        <Button
          variant="secondary"
          color="text"
          title={t('settings.about.reportBug')}
          icon={<Icon size={18}><Bug /></Icon>}
          testID="about-report-bug"
          onPress={handleReportBug}
        />
        <Button
          variant="secondary"
          color="text"
          title={copied ? t('settings.about.diagnosticsCopied') : t('settings.about.copyDiagnostics')}
          icon={<Icon size={18}>{copied ? <Check /> : <Copy />}</Icon>}
          testID="about-copy-diagnostics"
          onPress={() => void handleCopyDiagnostics()}
        />
        <Typography variant="caption" color="secondary" align="center">
          {t('settings.about.diagnosticsDisclosure')}
        </Typography>
      </Stack>
    </SettingsPage>
  );
}
