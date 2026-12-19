import React from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { ShiftOccurrence } from '@/api/shiftReservations.api';
import {
  classifyShiftSlot,
  durationLabelLocalized,
  shiftDateLabelLocalized,
  shiftMinutes,
  shiftTimeRangeLocalized,
} from '@/utils/shiftReservations';
import { slotVisuals } from './AvailableShiftCard';

export function ShiftBookingModal({
  visible,
  shift,
  submitting,
  hasSalaryPreview,
  onConfirm,
  onClose,
}: {
  visible: boolean;
  shift: ShiftOccurrence | null;
  submitting: boolean;
  hasSalaryPreview: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation('provider');
  if (!visible || !shift) return null;

  const lang = i18n.language;
  const visual = slotVisuals[classifyShiftSlot(shift.startsAt, shift.kind)];
  const minutes = shiftMinutes(shift.startsAt, shift.endsAt);
  const incentive = shift.incentive;
  const rateSummary = incentive
    ? `${t('shiftBonusRate')}: ₹${incentive.hourlyAmount} ${t('perHour')}`
    : hasSalaryPreview
      ? t('rateOnReservationNote')
      : t('noIncentiveConfigured');

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => { if (!submitting) onClose(); }}
    >
      <Pressable
        accessible={false}
        style={styles.backdrop}
        onPress={() => { if (!submitting) onClose(); }}
      >
        <Pressable style={styles.sheet} onPress={() => {}}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
            <View style={styles.topRow}>
              <View style={[styles.iconWrap, { backgroundColor: visual.bg }]}>
                <Ionicons name={visual.icon} size={24} color={visual.fg} />
              </View>
              <View style={{ flex: 1 }}>
                <Text accessibilityRole="header" style={styles.title}>{t('confirmBookingTitle')}</Text>
                <Text style={styles.subtitle}>{shift.name}</Text>
              </View>
            </View>

            <View style={styles.summaryBox}>
              <View style={styles.detailRow}>
                <Ionicons name="calendar-outline" size={18} color="#075331" />
                <Text style={styles.detailText}>{shiftDateLabelLocalized(shift.serviceDate, lang, true)}</Text>
              </View>
              <View style={styles.detailRow}>
                <Ionicons name="time-outline" size={18} color="#075331" />
                <Text style={styles.detailText}>
                  {shiftTimeRangeLocalized(shift.startsAt, shift.endsAt, lang, t('nextDay'))} · {durationLabelLocalized(minutes, lang)}
                </Text>
              </View>
              <View style={styles.detailRow}>
                <Ionicons name="cash-outline" size={18} color="#075331" />
                <Text style={styles.detailText}>{rateSummary}</Text>
              </View>
            </View>

            <View style={styles.conditionsBox}>
              <Text style={styles.conditionsTitle}>{t('bookingConditionsTitle')}</Text>
              <Text style={styles.conditionItem}>• {t('bookingCondCheckIn')}</Text>
              <Text style={styles.conditionItem}>• {t('bookingCondCancel')}</Text>
              <Text style={styles.conditionItem}>• {t('bookingCondAttendance')}</Text>
            </View>

            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: submitting, busy: submitting }}
                disabled={submitting}
                onPress={onConfirm}
                style={({ pressed }) => [styles.primaryBtn, submitting && styles.disabledBtn, pressed && !submitting && styles.pressed]}
              >
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Ionicons name="checkmark-circle-outline" size={18} color="#FFFFFF" />
                )}
                <Text style={styles.primaryText}>{t('confirmBookingAction')}</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: submitting }}
                disabled={submitting}
                onPress={onClose}
                style={({ pressed }) => [styles.secondaryBtn, submitting && styles.disabledBtn, pressed && !submitting && styles.pressed]}
              >
                <Text style={styles.secondaryText}>{t('goBackAction')}</Text>
              </Pressable>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    maxHeight: '86%',
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: '#DCE8DF',
    elevation: 10,
  },
  scrollContent: {
    padding: 20,
    gap: 14,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
    color: '#033921',
  },
  subtitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#37584A',
    marginTop: 2,
  },
  summaryBox: {
    backgroundColor: '#F3F8F4',
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  detailText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
    lineHeight: 21,
  },
  conditionsBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    padding: 12,
    gap: 6,
  },
  conditionsTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
  },
  conditionItem: {
    fontSize: 13,
    color: '#78350F',
    lineHeight: 19,
  },
  actions: {
    gap: 10,
    marginTop: 4,
  },
  primaryBtn: {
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
  secondaryBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#EDF6EE',
    borderWidth: 1,
    borderColor: '#C5DDD0',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  disabledBtn: {
    opacity: 0.6,
  },
  pressed: {
    opacity: 0.85,
  },
  primaryText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  secondaryText: {
    color: '#033921',
    fontSize: 15,
    fontWeight: '700',
  },
});
