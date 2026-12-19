import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { ShiftOccurrence } from '@/api/shiftReservations.api';
import {
  classifyShiftSlot,
  durationLabelLocalized,
  shiftMinutes,
  shiftTimeRangeLocalized,
  type ShiftSlotKind,
} from '@/utils/shiftReservations';

export const slotVisuals: Record<
  ShiftSlotKind,
  { icon: keyof typeof Ionicons.glyphMap; bg: string; fg: string; labelKey: string }
> = {
  morning: { icon: 'sunny-outline', bg: '#FEF3C7', fg: '#92400E', labelKey: 'slotMorning' },
  afternoon: { icon: 'partly-sunny-outline', bg: '#E0F2FE', fg: '#075985', labelKey: 'slotAfternoon' },
  evening: { icon: 'moon-outline', bg: '#EDE9FE', fg: '#5B21B6', labelKey: 'slotEvening' },
  night: { icon: 'cloudy-night-outline', bg: '#E2E8F0', fg: '#334155', labelKey: 'slotNight' },
  special: { icon: 'star-outline', bg: '#DCFCE7', fg: '#065F46', labelKey: 'shiftKindSpecial' },
  festival: { icon: 'sparkles-outline', bg: '#FFE4E6', fg: '#9F1239', labelKey: 'shiftKindFestival' },
};

const kindBadgeKeys: Record<ShiftOccurrence['kind'], string> = {
  REGULAR: 'shiftKindRegular',
  SPECIAL: 'shiftKindSpecial',
  FESTIVAL: 'shiftKindFestival',
};

export function AvailableShiftCard({
  shift,
  disabled,
  loading,
  hasSalaryPreview,
  onBook,
}: {
  shift: ShiftOccurrence;
  disabled: boolean;
  loading: boolean;
  hasSalaryPreview: boolean;
  onBook: (shift: ShiftOccurrence) => void;
}) {
  const { t, i18n } = useTranslation('provider');
  const lang = i18n.language;
  const slot = classifyShiftSlot(shift.startsAt, shift.kind);
  const visual = slotVisuals[slot];
  const minutes = shiftMinutes(shift.startsAt, shift.endsAt);
  const fullOrStarted = Date.parse(shift.startsAt) <= Date.now() || shift.availableCapacity === 0;
  const buttonDisabled = disabled || fullOrStarted || loading;

  const spotsText = shift.capacity === null
    ? t('unlimitedSpots')
    : shift.availableCapacity === 0
      ? t('shiftFull')
      : shift.availableCapacity === 1
        ? `1 ${t('spotLeft')}`
        : `${shift.availableCapacity} ${t('spotsLeft')}`;

  const incentive = shift.incentive;
  const incentiveText = incentive
    ? `${t('shiftBonusRate')}: ₹${incentive.hourlyAmount} ${t('perHour')}`
    : hasSalaryPreview
      ? t('rateOnReservationNote')
      : t('noIncentiveConfigured');

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, { backgroundColor: visual.bg }]}>
          <Ionicons name={visual.icon} size={22} color={visual.fg} />
        </View>
        <View style={styles.titleCol}>
          <Text style={styles.name}>{shift.name}</Text>
          <View style={styles.badgeRow}>
            <View style={[styles.pill, { backgroundColor: visual.bg }]}>
              <Text style={[styles.pillText, { color: visual.fg }]}>{t(visual.labelKey)}</Text>
            </View>
            {shift.kind !== 'REGULAR' && (
              <View style={styles.specialPill}>
                <Text style={styles.specialPillText}>{t(kindBadgeKeys[shift.kind])}</Text>
              </View>
            )}
          </View>
        </View>
      </View>

      <View style={styles.timeBox}>
        <View style={styles.timeRow}>
          <Ionicons name="time-outline" size={18} color="#033921" />
          <Text style={styles.timeText}>
            {shiftTimeRangeLocalized(shift.startsAt, shift.endsAt, lang, t('nextDay'))}
          </Text>
        </View>
        <View style={styles.durationPill}>
          <Text style={styles.durationText}>{durationLabelLocalized(minutes, lang)}</Text>
        </View>
      </View>

      <View style={styles.metaList}>
        <View style={styles.metaRow}>
          <View style={[styles.dot, { backgroundColor: fullOrStarted ? '#DC2626' : '#059669' }]} />
          <Text style={[styles.metaText, fullOrStarted && styles.metaAlert]}>{spotsText}</Text>
        </View>
        <View style={styles.metaRow}>
          <Ionicons name="cash-outline" size={16} color="#075331" />
          <Text style={styles.metaText}>{incentiveText}</Text>
        </View>
        {!!incentive?.note && (
          <Text style={styles.noteText}>{incentive.note}</Text>
        )}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: buttonDisabled, busy: loading }}
        disabled={buttonDisabled}
        onPress={() => onBook(shift)}
        style={({ pressed }) => [
          styles.bookBtn,
          buttonDisabled && styles.bookBtnDisabled,
          pressed && !buttonDisabled && styles.bookBtnPressed,
        ]}
      >
        <Ionicons
          name={fullOrStarted ? 'lock-closed-outline' : 'calendar-outline'}
          size={18}
          color="#FFFFFF"
        />
        <Text style={styles.bookBtnText}>
          {loading ? t('changing') : fullOrStarted ? t('shiftUnavailableBtn') : t('bookShiftBtn')}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#DCE8DF',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleCol: {
    flex: 1,
    gap: 4,
  },
  name: {
    fontSize: 18,
    fontWeight: '700',
    color: '#033921',
    flexShrink: 1,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  specialPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#033921',
  },
  specialPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  timeBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#F3F8F4',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  timeText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#033921',
    flexShrink: 1,
  },
  durationPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#C5DDD0',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  durationText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#075331',
  },
  metaList: {
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  metaText: {
    flex: 1,
    fontSize: 14,
    color: '#2B4639',
    fontWeight: '500',
  },
  metaAlert: {
    color: '#B91C1C',
    fontWeight: '600',
  },
  noteText: {
    fontSize: 13,
    color: '#526B5D',
    paddingLeft: 16,
  },
  bookBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#033921',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  bookBtnDisabled: {
    backgroundColor: '#7A8E83',
  },
  bookBtnPressed: {
    opacity: 0.88,
  },
  bookBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
