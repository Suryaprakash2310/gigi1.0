import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { AttendanceAction, AttendanceRecord } from '@/api/shiftAttendance.api';
import type { ShiftReservation } from '@/api/shiftReservations.api';
import AppButton from '@/components/ui/AppButton';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { localClock } from '@/screens/EmpDashboard/dashboardState';
import {
  checkInEarlyMs,
  effectiveEndMs,
  isActiveOpenAttendance,
  isDelayedCheckoutRecord,
  isExpiredUnresolvedRecord,
  isPendingReviewRecord,
  isRecoveredRecord,
  type AttendanceAvailabilityHint,
} from '@/utils/shiftAttendance';
import {
  cancellationClosed,
  cancellationCutoff,
  classifyShiftSlot,
  durationLabelLocalized,
  istDate,
  shiftDateLabelLocalized,
  shiftMinutes,
  shiftTimeRangeLocalized,
} from '@/utils/shiftReservations';
import { slotVisuals } from './AvailableShiftCard';

export function ReservationCard({
  reservation,
  record,
  continuousAnchor,
  availability,
  now,
  canCheckIn,
  isCurrentActive,
  unresolvedBlocksCheckIn,
  attendanceBusy,
  pendingAttendance,
  missingAnchor,
  cancelDisabled,
  cancelling,
  attendanceBlocksCancellation,
  onAttendanceAction,
  onVerifyAttendance,
  onCancel,
  rateSection,
  attendanceDetailsSection,
}: {
  reservation: ShiftReservation;
  record?: AttendanceRecord;
  continuousAnchor?: AttendanceRecord;
  availability?: AttendanceAvailabilityHint;
  now: number;
  canCheckIn: boolean;
  isCurrentActive: boolean;
  unresolvedBlocksCheckIn?: boolean;
  attendanceBusy: boolean;
  pendingAttendance?: AttendanceAction;
  missingAnchor: boolean;
  cancelDisabled: boolean;
  cancelling: boolean;
  attendanceBlocksCancellation: boolean;
  onAttendanceAction: (record: AttendanceRecord, action: AttendanceAction) => void;
  onVerifyAttendance: () => void;
  onCancel: (reservation: ShiftReservation) => void;
  rateSection?: React.ReactNode;
  attendanceDetailsSection?: React.ReactNode;
}) {
  const { t, i18n } = useTranslation('provider');
  const lang = i18n.language;
  const reducedMotion = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const expandAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      expandAnim.setValue(expanded ? 1 : 0);
      return;
    }
    Animated.timing(expandAnim, {
      toValue: expanded ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [expandAnim, expanded, reducedMotion]);

  const actionTarget = continuousAnchor ?? record;
  const reserved = reservation.status === 'RESERVED';
  const ended = (record ? effectiveEndMs(record) : Date.parse(reservation.endsAt)) <= now;
  const recovered = !!record && isRecoveredRecord(record);
  const unresolvedHistorical = !!record && isExpiredUnresolvedRecord(record, now, availability) && !isCurrentActive;
  const delayedCheckout = !!record && isDelayedCheckoutRecord(record);
  const pendingReview = !!record && isPendingReviewRecord(record);
  const isContinuation = !!record && (record.lifecycle === 'CONTINUATION' || !!continuousAnchor);
  const closed = cancellationClosed(reservation.startsAt, now);
  const cutoffIso = closed ? null : new Date(cancellationCutoff(reservation.startsAt)).toISOString();
  const visual = slotVisuals[classifyShiftSlot(reservation.startsAt, reservation.occurrence?.kind ?? 'REGULAR')];
  const minutes = shiftMinutes(reservation.startsAt, reservation.endsAt);

  let statusLabel = t('statusReserved');
  let statusBg = '#DCFCE7';
  let statusFg = '#065F46';

  if (!reserved) {
    statusLabel = t('statusCancelled');
    statusBg = '#F1F5F9';
    statusFg = '#475569';
  } else if (recovered) {
    statusLabel = t('statusRecoveredShift');
    statusBg = '#FEF3C7';
    statusFg = '#92400E';
  } else if (unresolvedHistorical) {
    statusLabel = t('statusExpiredUnresolved');
    statusBg = '#FEF3C7';
    statusFg = '#92400E';
  } else if (isContinuation && isCurrentActive) {
    statusLabel = t('statusContinuationShift');
    statusBg = '#D1FAE5';
    statusFg = '#065F46';
  } else if (actionTarget?.status === 'ON_BREAK' && isCurrentActive) {
    statusLabel = t('break');
    statusBg = '#FEF3C7';
    statusFg = '#92400E';
  } else if (actionTarget?.status === 'CHECKED_IN' && isCurrentActive) {
    statusLabel = t('statusActiveShift');
    statusBg = '#D1FAE5';
    statusFg = '#065F46';
  } else if (record?.status === 'CHECKED_OUT') {
    statusLabel = t('statusCompletedShift');
    statusBg = delayedCheckout || pendingReview ? '#FEF3C7' : '#E0F2FE';
    statusFg = delayedCheckout || pendingReview ? '#92400E' : '#075985';
  } else if (record?.status === 'MISSED') {
    statusLabel = t('missed');
    statusBg = '#FEE2E2';
    statusFg = '#991B1B';
  } else if (canCheckIn) {
    statusLabel = t('statusReadyCheckIn');
    statusBg = '#DBEAFE';
    statusFg = '#1E40AF';
  } else if (ended) {
    statusLabel = t('statusEndedShift');
    statusBg = '#F1F5F9';
    statusFg = '#475569';
  }

  const showActiveBreakControls = !!actionTarget && isCurrentActive &&
    isActiveOpenAttendance(actionTarget, now, availability);
  const readyCheckInWindow = !!record &&
    record.status === 'NOT_CHECKED_IN' &&
    !isContinuation &&
    !canAccrueBlocked(record) &&
    now >= Date.parse(record.startsAt) - checkInEarlyMs &&
    now < Date.parse(record.endsAt);

  function canAccrueBlocked(item: AttendanceRecord) {
    return item.lifecycle === 'EXPIRED_UNRESOLVED' || isRecoveredRecord(item);
  }

  return (
    <View style={[styles.card, unresolvedHistorical && styles.unresolvedCard]}>
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, { backgroundColor: visual.bg }]}>
          <Ionicons name={visual.icon} size={22} color={visual.fg} />
        </View>
        <View style={styles.titleCol}>
          <Text style={styles.name}>{reservation.occurrence?.name ?? 'Shift'}</Text>
          <View style={styles.statusRow}>
            <View style={[styles.statusPill, { backgroundColor: statusBg }]}>
              <Text style={[styles.statusText, { color: statusFg }]}>{statusLabel}</Text>
            </View>
            <Text style={styles.durationText}>{durationLabelLocalized(minutes, lang)}</Text>
          </View>
        </View>
      </View>

      <View style={styles.timeRow}>
        <Ionicons name="time-outline" size={17} color="#033921" />
        <Text style={styles.timeText}>
          {shiftTimeRangeLocalized(reservation.startsAt, reservation.endsAt, lang, t('nextDay'))}
        </Text>
      </View>

      {recovered && (
        <View style={styles.warningBanner}>
          <Ionicons name="shield-checkmark-outline" size={18} color="#92400E" />
          <Text style={styles.warningText}>{t('statusRecoveredShift')} · {t('statusPendingReview')}</Text>
        </View>
      )}

      {unresolvedHistorical && (
        <View style={styles.warningBanner}>
          <Ionicons name="alert-circle-outline" size={18} color="#92400E" />
          <Text style={styles.warningText}>{t('unresolvedHistoricalNote')}</Text>
        </View>
      )}

      {delayedCheckout && (
        <View style={styles.warningBanner}>
          <Ionicons name="time-outline" size={18} color="#92400E" />
          <Text style={styles.warningText}>{t('delayedCheckoutWarning')}</Text>
        </View>
      )}

      {pendingReview && !recovered && !unresolvedHistorical && !delayedCheckout && (
        <View style={styles.warningBanner}>
          <Ionicons name="alert-circle-outline" size={18} color="#92400E" />
          <Text style={styles.warningText}>{t('statusPendingReview')}</Text>
        </View>
      )}

      {readyCheckInWindow && record && (
        <View style={styles.actionGroup}>
          <AppButton
            title={t('checkIn')}
            disabled={attendanceBusy || !!unresolvedBlocksCheckIn}
            loading={pendingAttendance === 'check-in'}
            onPress={() => onAttendanceAction(record, 'check-in')}
          />
        </View>
      )}

      {showActiveBreakControls && actionTarget && (
        <View style={styles.actionGroup}>
          {missingAnchor && (
            <AppButton
              title={t('verifyAttendance')}
              variant="text"
              disabled={attendanceBusy}
              onPress={onVerifyAttendance}
            />
          )}
          <View style={styles.buttonPair}>
            <View style={{ flex: 1 }}>
              <AppButton
                title={actionTarget.status === 'ON_BREAK' ? t('resume') : t('start')}
                disabled={attendanceBusy || missingAnchor}
                loading={pendingAttendance === 'break-start' || pendingAttendance === 'break-end'}
                onPress={() => onAttendanceAction(actionTarget, actionTarget.status === 'ON_BREAK' ? 'break-end' : 'break-start')}
              />
            </View>
            <View style={{ flex: 1 }}>
              <AppButton
                title={t('end')}
                variant="outline"
                disabled={attendanceBusy || missingAnchor}
                loading={pendingAttendance === 'check-out'}
                onPress={() => onAttendanceAction(actionTarget, 'check-out')}
              />
            </View>
          </View>
        </View>
      )}

      {reserved && !closed && !attendanceBlocksCancellation && !ended && (
        <AppButton
          title={t('cancelShiftAction')}
          variant="outline"
          disabled={cancelDisabled}
          loading={cancelling}
          onPress={() => onCancel(reservation)}
        />
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(prev => !prev)}
        style={styles.detailsToggle}
      >
        <Text style={styles.detailsToggleText}>
          {expanded ? t('hideDetails') : t('viewDetails')}
        </Text>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color="#075331"
        />
      </Pressable>

      {expanded && (
        <Animated.View style={[styles.detailsPanel, { opacity: reducedMotion ? 1 : expandAnim }]}>
          {attendanceDetailsSection}
          {rateSection}
          {reserved && (
            <Text style={styles.conditionNote}>
              {cutoffIso
                ? `${t('cancelClosesAt')} ${shiftDateLabelLocalized(istDate(cutoffIso), lang)} · ${localClock(cutoffIso, lang)}. ${attendanceBlocksCancellation ? t('cancelBlockedAttendance') : t('cancelServerChecks')}`
                : t('cancelClosedPast')}
            </Text>
          )}
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: '#DCE8DF',
  },
  unresolvedCard: {
    borderColor: '#F3C97A',
    backgroundColor: '#FFFDF7',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleCol: {
    flex: 1,
    gap: 4,
  },
  name: {
    fontSize: 17,
    fontWeight: '700',
    color: '#033921',
    flexShrink: 1,
  },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  durationText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#4A6557',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F3F8F4',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  timeText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#033921',
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFF7E6',
    borderWidth: 1,
    borderColor: '#F3C97A',
    borderRadius: 12,
    padding: 10,
  },
  warningText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: '#7A4300',
  },
  actionGroup: {
    gap: 8,
  },
  buttonPair: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  detailsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderTopWidth: 1,
    borderTopColor: '#E5EFE8',
  },
  detailsToggleText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#075331',
  },
  detailsPanel: {
    gap: 10,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#EEF4F0',
  },
  conditionNote: {
    fontSize: 13,
    lineHeight: 19,
    color: '#526B5D',
  },
});
