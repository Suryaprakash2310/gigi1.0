import { useTranslation } from 'react-i18next';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { AttendanceAction, AttendanceRecord } from '@/api/shiftAttendance.api';
import { updateActiveStatus } from '@/api/activeStatus';
import AttendanceDetails from '@/components/AttendanceDetails';
import AppButton from '@/components/ui/AppButton';
import { Card } from '@/components/ui/Card';
import { useProviderBooking } from '@/context/ProviderBookingContext';
import { useShiftAttendance } from '@/hooks/useShiftAttendance';
import { theme } from '@/theme/theme';
import {
  checkInEarlyMs,
  effectiveEndMs,
  isActiveOpenAttendance,
  selectAttendance,
} from '@/utils/shiftAttendance';
import { localClock, localDate } from './dashboardState';
import { istDate } from '@/utils/shiftReservations';

export default function ShiftAttendanceCard({ onMyShifts, children }: { onMyShifts: () => void; children?: React.ReactNode }) {
  const { t, i18n } = useTranslation('provider');
  const shiftHours = (start: string, end: string) =>
    localClock(start, i18n.language) + ' – ' + localClock(end, i18n.language) +
    (istDate(start) === istDate(end) ? '' : ' ' + t('nextDay'));
  const { records, loading, disabled, error, feedback, feedbackKey, pending, needsReview, refresh, reload, submit } = useShiftAttendance();
  const { operationalAvailability } = useProviderBooking();
  const { mode, availability, refresh: refreshAvailability, update: updateAvailability, setWindows } = operationalAvailability;
  const isFocused = useIsFocused();
  const [, updateClock] = useState(0);
  const confirming = useRef(false);
  const now = Date.now();
  const availabilityHint = {
    attendanceReservationId: availability?.attendanceReservationId,
    attendanceExpired: availability?.attendanceExpired,
  };
  const { current, upcoming, unresolved, continuousAnchor } = selectAttendance(records, now, availabilityHint);
  const attendanceTarget = continuousAnchor ?? current;
  const canCheckIn = current?.status === 'NOT_CHECKED_IN' &&
    current?.lifecycle !== 'CONTINUATION' &&
    !continuousAnchor &&
    now >= Date.parse(current.startsAt) - checkInEarlyMs &&
    now < Date.parse(current.endsAt);
  const active = !!attendanceTarget && isActiveOpenAttendance(attendanceTarget, now, availabilityHint);
  const busy = loading || !!pending || !!error || needsReview;
  const missingAnchor = active && mode === 'v2' &&
    (!!availability?.attendanceExpired || attendanceTarget.reservationId !== availability?.attendanceReservationId);

  useEffect(() => {
    setWindows(records);
    return () => setWindows([]);
  }, [records, setWindows]);

  useEffect(() => {
    if (!isFocused || disabled) return;
    const boundaries = records
      .filter(record => record.status === 'NOT_CHECKED_IN' || isActiveOpenAttendance(record, now, availabilityHint))
      .flatMap(record => [Date.parse(record.startsAt) - checkInEarlyMs, Date.parse(record.startsAt), effectiveEndMs(record)])
      .filter(time => Number.isFinite(time) && time > now);
    if (active && attendanceTarget?.status === 'ON_BREAK') boundaries.push(now + 60_000);
    if (!boundaries.length) return;
    const next = Math.min(...boundaries);
    const timer = setTimeout(() => {
      updateClock(value => value + 1);
      if (records.some(record =>
        (record.status === 'NOT_CHECKED_IN' || isActiveOpenAttendance(record, next - 1, availabilityHint)) &&
        effectiveEndMs(record) === next
      )) {
        void refresh(true);
        if (mode !== 'legacy') void refreshAvailability();
      }
    }, Math.min(next - now, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [isFocused, disabled, records, now, active, attendanceTarget?.status, availability?.attendanceExpired, availability?.attendanceReservationId, refresh, mode, refreshAvailability]);

  const act = (target: AttendanceRecord, action: AttendanceAction, expiredRecovery = false) => {
    if (!target || busy || confirming.current) return;
    const targetMissingAnchor = !expiredRecovery && action !== 'check-in' && mode === 'v2' &&
      (!!availability?.attendanceExpired || target.reservationId !== availability?.attendanceReservationId);
    if (targetMissingAnchor) return;
    const send = async () => {
      await submit(target, action);
      if (mode !== 'legacy') await refreshAvailability();
      const recorded = await submit(current, action);
      if (mode !== 'legacy') {
        const nextAvailability = await refreshAvailability();
        if (action === 'check-out' && recorded && (nextAvailability?.onlineIntent ?? availability?.onlineIntent)) {
          await updateAvailability(false);
          try {
            await updateActiveStatus(false, 8000);
          } catch {
            // Keep V2 onlineIntent authoritative if active-status fails
          }
        }
      }
    };
    if (action === 'check-out' && (expiredRecovery || Date.now() < effectiveEndMs(target))) {
      confirming.current = true;
      const close = () => { confirming.current = false; };
      Alert.alert(
        expiredRecovery ? t('closeSessionConfirmTitle') : t('earlyCheckOutTitle'),
        expiredRecovery ? t('closeSessionConfirmBody') : t('earlyCheckOutBody'),
        [
          { text: expiredRecovery ? t('stayOpen') : t('stayCheckedIn'), style: 'cancel', onPress: close },
          { text: expiredRecovery ? t('closeSession') : t('end'), onPress: () => { close(); void send(); } },
        ],
        { cancelable: true, onDismiss: close },
      );
      return;
    }
    void send();
  };

  return (
    <>
      <Card style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>{t('current')}</Text>
        {disabled && <Text style={styles.body}>{t('shiftAttendanceUnavailable')}</Text>}
        {!disabled && (
          <>
            {loading && <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Loading attendance" />}
            {error && <Text accessibilityLiveRegion="polite" style={styles.body}>{error}</Text>}
            {feedback && <Text accessibilityLiveRegion="polite" style={styles.body}>{feedbackKey ? t(feedbackKey) : feedback}</Text>}
            {(error || needsReview) && <AppButton title={t('refreshAttendance')} variant="outline"
              disabled={loading || !!pending} onPress={() => void reload()} />}
            {!loading && !error && !current && <Text style={styles.body}>{t('noShift')}</Text>}
            {current && attendanceTarget && <View style={styles.section}>
              <Text style={styles.body}>{localDate(current.startsAt, i18n.language, false)}</Text>
              <Text style={styles.body}>{shiftHours(current.startsAt, current.endsAt)}</Text>
              {continuousAnchor && (
                <Text style={styles.badgeText}>{t('continuousShift')}</Text>
              )}
              <AttendanceDetails record={attendanceTarget} now={now} dashboard availability={availabilityHint} />
              {canCheckIn && <AppButton title={t('checkIn')} disabled={busy}
                loading={pending === 'check-in'} onPress={() => act(current, 'check-in')} />}
              {active && (
                <>
                  {missingAnchor && <AppButton title={t('verifyAttendance')} variant="text" disabled={busy}
                    onPress={() => { void refreshAvailability(); void reload(); }} />}
                  <AppButton title={attendanceTarget.status === 'ON_BREAK' ? t('resume') : t('start')} disabled={busy || missingAnchor}
                    loading={pending === 'break-start' || pending === 'break-end'}
                    onPress={() => act(attendanceTarget, attendanceTarget.status === 'ON_BREAK' ? 'break-end' : 'break-start')} />
                  <AppButton title={t('end')} variant="outline" disabled={busy || missingAnchor}
                    loading={pending === 'check-out'} onPress={() => act(attendanceTarget, 'check-out')} />
                </>
              )}
            </View>}
          </>
        )}
      </Card>
      {!disabled && unresolved.length > 0 && unresolved.map(item => {
        const unresolvedOtherAnchor = mode === 'v2' &&
          !!availability?.attendanceReservationId &&
          item.reservationId !== availability.attendanceReservationId;
        return (
          <Card key={item.reservationId} style={styles.unresolvedCard}>
            <View style={styles.unresolvedHeader}>
              <Text accessibilityRole="header" style={styles.unresolvedTitle}>{t('unresolvedTitle')}</Text>
              <View style={styles.endedPill}>
                <Text style={styles.endedPillText}>{t('unresolvedEnded')}</Text>
              </View>
            </View>
            <Text style={styles.body}>{localDate(item.startsAt, i18n.language, true)}</Text>
            <Text style={styles.body}>{shiftHours(item.startsAt, item.endsAt)}</Text>
            <AttendanceDetails record={item} now={now} dashboard availability={availabilityHint} />
            <Text accessibilityLiveRegion="polite" style={styles.warningNote}>{t('unresolvedMessage')}</Text>
            {unresolvedOtherAnchor ? (
              <AppButton title={t('verifyAttendance')} variant="outline" disabled={busy}
                onPress={() => { void refreshAvailability(); void reload(); }} />
            ) : (
              <AppButton title={t('closeSession')} variant="outline" disabled={busy}
                loading={pending === 'check-out'} onPress={() => act(item, 'check-out', true)} />
            )}
          </Card>
        );
      })}
      {children}
      <Card style={styles.card}>
        <Text style={styles.title}>{t('next')}</Text>
        {loading && <Text style={styles.body}>{t('loading')}</Text>}
        {(disabled || !!error) && <Text style={styles.body}>{t('unavailable')}</Text>}
        {!disabled && !error && !loading && !upcoming && <Text style={styles.body}>{t('noNext')}</Text>}
        {!disabled && !error && (
          <>
            {upcoming && <View style={styles.section}>
              <Text style={styles.body}>{localDate(upcoming.startsAt, i18n.language, false)}</Text>
              <Text style={styles.body}>{shiftHours(upcoming.startsAt, upcoming.endsAt)}</Text>
            </View>}
            {upcoming && <Text style={styles.body}>{t('early')}</Text>}
          </>
        )}
        <AppButton title={t('shifts')} variant="text" onPress={onMyShifts} />
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, padding: 16, borderRadius: 18, backgroundColor: '#fff', elevation: 0, shadowOpacity: 0, borderWidth: 1, borderColor: '#E0E9E2' },
  unresolvedCard: { gap: 10, padding: 16, borderRadius: 18, backgroundColor: '#FFF7E6', elevation: 0, shadowOpacity: 0, borderWidth: 1, borderColor: '#F3C97A' },
  unresolvedHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  unresolvedTitle: { ...theme.typography.subheading, fontWeight: '700', color: '#7A4300', flexShrink: 1 },
  endedPill: { backgroundColor: '#FDE6B6', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  endedPillText: { fontSize: 12, fontWeight: '700', color: '#7A4300' },
  badgeText: { fontSize: 13, fontWeight: '600', color: '#075331' },
  warningNote: { fontSize: 14, lineHeight: 20, color: '#6E3B00' },
  section: { gap: 8, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 8 },
  title: { ...theme.typography.subheading, fontWeight: '600', color: theme.colors.text },
  body: { ...theme.typography.body, color: theme.colors.text },
});
