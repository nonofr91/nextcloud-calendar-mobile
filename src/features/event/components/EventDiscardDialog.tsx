import { useTranslation } from 'react-i18next';
import { Dialog, Button, Typography, Stack } from '@/ui/components';

interface Props {
  visible: boolean;
  onKeepEditing: () => void;
  onDiscard: () => void;
}

export function EventDiscardDialog({ visible, onKeepEditing, onDiscard }: Props) {
  const { t } = useTranslation();
  return (
    <Dialog visible={visible} onClose={onKeepEditing}>
      <Stack gap={16}>
        <Typography variant="h4">{t('event.discardTitle')}</Typography>
        <Typography variant="body2" color="secondary">{t('event.discardMessage')}</Typography>
        <Stack gap={8}>
          <Button
            testID="discard-keep-editing"
            title={t('event.discardKeepEditing')}
            onPress={onKeepEditing}
          />
          <Button
            testID="discard-confirm"
            variant="primary"
            color="danger"
            title={t('event.discardQuit')}
            onPress={onDiscard}
          />
        </Stack>
      </Stack>
    </Dialog>
  );
}
