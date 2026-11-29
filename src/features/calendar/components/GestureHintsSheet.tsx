import React from 'react';
import { StyleSheet } from 'react-native';
import { useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { MoveVertical, UnfoldVertical, Plus } from 'lucide-react-native';
import { Sheet, Stack, Typography, Button } from '@/ui/components';

interface Props {
  visible: boolean;
  onClose: () => void;
  onAcknowledge: () => void;
}

function HintRow({ icon, text }: { icon: React.ReactNode; text: string }) {
  const { colors } = useTheme();
  return (
    <Stack direction="horizontal" vAlign="center" gap={14} style={styles.row}>
      {icon}
      <Typography variant="body2" color="text" style={styles.hintText}>
        {text}
      </Typography>
    </Stack>
  );
}

export function GestureHintsSheet({ visible, onClose, onAcknowledge }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();

  return (
    <Sheet visible={visible} onClose={onClose} title={t('calendar.gestureHintsTitle')}>
      <Stack gap={18} style={styles.body}>
        <HintRow
          icon={<MoveVertical size={26} color={colors.primary} />}
          text={t('calendar.gestureHintMove')}
        />
        <HintRow
          icon={<UnfoldVertical size={26} color={colors.primary} />}
          text={t('calendar.gestureHintResize')}
        />
        <HintRow
          icon={<Plus size={26} color={colors.primary} />}
          text={t('calendar.gestureHintCreate')}
        />
        <Button
          testID="gesture-hints-ok"
          variant="primary"
          size="large"
          title={t('calendar.gestureHintsOk')}
          onPress={onAcknowledge}
        />
      </Stack>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 8 },
  row: { alignItems: 'center' },
  hintText: { flex: 1 },
});
