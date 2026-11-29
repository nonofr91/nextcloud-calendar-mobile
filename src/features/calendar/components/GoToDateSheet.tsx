import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { Sheet, Stack, Typography, AnimatedPressable, IconButton } from '@/ui/components';

interface Props {
  visible: boolean;
  currentDate: Date;
  onClose: () => void;
  onSelect: (date: Date) => void;
}

export function GoToDateSheet({ visible, currentDate, onClose, onSelect }: Props) {
  const { colors, radius, spacing } = useTheme();
  const { t, i18n } = useTranslation();
  const [year, setYear] = useState(currentDate.getFullYear());

  // Reset the displayed year each time the sheet opens on a new date
  const [lastVisible, setLastVisible] = useState(visible);
  if (visible !== lastVisible) {
    setLastVisible(visible);
    if (visible) setYear(currentDate.getFullYear());
  }

  const months = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(i18n.language, { month: 'short' });
    return Array.from({ length: 12 }, (_, m) => fmt.format(new Date(2026, m, 1)));
  }, [i18n.language]);

  const now = new Date();

  return (
    <Sheet visible={visible} onClose={onClose} title={t('calendar.goToDate')}>
      <Stack gap={spacing.lg} style={[styles.body, { paddingHorizontal: spacing.xl }]}>
        <Stack direction="horizontal" vAlign="center" style={styles.yearRow}>
          <IconButton
            testID="goto-year-prev"
            variant="ghost"
            round
            size={40}
            onPress={() => setYear((y) => y - 1)}
            accessibilityLabel={t('calendar.previousYear')}
          >
            <ChevronLeft size={24} color={colors.text} />
          </IconButton>
          <Typography testID="goto-year-label" variant="h3" weight="700" align="center" style={styles.yearLabel}>
            {String(year)}
          </Typography>
          <IconButton
            testID="goto-year-next"
            variant="ghost"
            round
            size={40}
            onPress={() => setYear((y) => y + 1)}
            accessibilityLabel={t('calendar.nextYear')}
          >
            <ChevronRight size={24} color={colors.text} />
          </IconButton>
        </Stack>

        <View style={styles.grid}>
          {months.map((label, m) => {
            const isCurrent = year === now.getFullYear() && m === now.getMonth();
            const isSelected = year === currentDate.getFullYear() && m === currentDate.getMonth();
            return (
              <AnimatedPressable
                key={m}
                testID={`goto-month-${m}`}
                onPress={() => {
                  onSelect(new Date(year, m, 1, 12, 0, 0));
                  onClose();
                }}
                style={[
                  styles.monthCell,
                  { paddingVertical: spacing.lg },
                  { borderRadius: radius.md },
                  isSelected && { backgroundColor: colors.primary },
                  !isSelected && isCurrent && { backgroundColor: colors.chipActive },
                ]}
              >
                <Typography
                  variant="body2"
                  weight={isSelected || isCurrent ? '700' : '400'}
                  align="center"
                  style={isSelected ? { color: colors.primaryText } : { color: colors.text }}
                >
                  {label}
                </Typography>
              </AnimatedPressable>
            );
          })}
        </View>
      </Stack>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {},
  yearRow: { justifyContent: 'space-between' },
  yearLabel: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  monthCell: {
    width: '33.33%',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
