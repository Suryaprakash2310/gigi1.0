import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { AttendanceAction } from '@/api/shiftAttendance.api';
import AttendanceDetails from '@/components/AttendanceDetails';
import AppButton from '@/components/ui/AppButton';
import { Card } from '@/components/ui/Card';
import { useProviderBooking } from '@/context/ProviderBookingContext';
import { useShiftAttendance } from '@/hooks/useShiftAttendance';
import { theme } from '@/theme/theme';
import { checkInEarlyMs, selectAttendance } from '@/utils/shiftAttendance';
import { attendanceTimeLabel, shiftTimeLabel } from '@/utils/shiftReservations';

export default function ShiftAttendanceCard({ onMyShifts }: { onMyShifts: () => void }) {
  const { records, loading, disabled, error, feedback, pending, needsReview, refresh, reload, submit } = useShiftAttendance();
  const { operationalAvailability } = useProviderBooking();
  const { mode, availability, refresh: refreshAvailability, setWindows } = operationalAvailability;
  const isFocused = useIsFocused();
  const [, updateClock] = useState(0);
  const confirming = useRef(false);
  const now = Date.now();
  const { current, upcoming } = selectAttendance(records, now, availability?.attendanceReservationId);
  const canCheckIn = current?.status === 'NOT_CHECKED_IN' &&
    now >= Date.parse(current.startsAt) - checkInEarlyMs && now < Date.parse(current.endsAt);
  const active = current?.status === 'CHECKED_IN' || current?.status === 'ON_BREAK';
  const busy = loading || !!pending || !!error || needsReview;
  const missingAnchor = active && mode === 'v2' && current.reservationId !== availability?.attendanceReservationId;

  useEffect(() => {
    setWindows(records);
    return () => setWindows([]);
  }, [records, setWindows]);

  useEffect(() => {
    if (!isFocused || disabled) return;
    const boundaries = records.filter(record => record.status === 'NOT_CHECKED_IN')
      .flatMap(record => [Date.parse(record.startsAt) - checkInEarlyMs, Date.parse(record.startsAt), Date.parse(record.endsAt)])
      .filter(time => time > now);
    if (current?.status === 'ON_BREAK') boundaries.push(now + 60_000);
    if (!boundaries.length) return;
    const next = Math.min(...boundaries);
    const timer = setTimeout(() => {
      updateClock(value => value + 1);
      if (records.some(record => record.status === 'NOT_CHECKED_IN' && Date.parse(record.endsAt) === next)) {
        void refresh();
      }
    }, next - now);
    return () => clearTimeout(timer);
  }, [isFocused, disabled, records, now, current?.status, refresh]);

  const act = (action: AttendanceAction) => {
    if (!current || busy || confirming.current || (action !== 'check-in' && missingAnchor)) return;
    const send = async () => {
      await submit(current, action);
      if (mode !== 'legacy') await refreshAvailability();
    };
    if (action === 'check-out' && Date.now() < Date.parse(current.endsAt)) {
      confirming.current = true;
      const close = () => { confirming.current = false; };
      Alert.alert('Check out early?', 'Your shift is still scheduled to run. Confirm to record an early checkout.', [
        { text: 'Stay checked in', style: 'cancel', onPress: close },
        { text: 'Check out', onPress: () => { close(); void send(); } },
      ], { cancelable: true, onDismiss: close });
      return;
    }
    void send();
  };

  return (
    <Card style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>Shift attendance</Text>
      {disabled && <Text style={styles.body}>Shift attendance is currently unavailable.</Text>}
      {!disabled && (
        <>
          {loading && <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Loading attendance" />}
          {error && <Text accessibilityLiveRegion="polite" style={styles.body}>{error}</Text>}
          {feedback && <Text accessibilityLiveRegion="polite" style={styles.body}>{feedback}</Text>}
          {(error || needsReview) && <AppButton title="Refresh attendance" variant="outline"
            disabled={loading || !!pending} onPress={() => void reload()} />}
          {!loading && !error && !current && !upcoming && <Text style={styles.body}>No current or upcoming reserved shifts.</Text>}
          {current && <View style={styles.section}>
            <Text style={styles.status}>Current shift</Text>
            <Text style={styles.body}>{attendanceTimeLabel(current.startsAt)}</Text>
            <Text style={styles.body}>{shiftTimeLabel(current.startsAt, current.endsAt)}</Text>
            <AttendanceDetails record={current} now={now} />
            {canCheckIn && <AppButton title="Check in" disabled={busy}
              loading={pending === 'check-in'} onPress={() => act('check-in')} />}
            {active && (
              <>
                {missingAnchor && <AppButton title="Verify active attendance" variant="text" disabled={busy}
                  onPress={() => { void refreshAvailability(); void reload(); }} />}
                <AppButton title={current.status === 'ON_BREAK' ? 'Resume shift' : 'Start break'} disabled={busy || missingAnchor}
                  loading={pending === 'break-start' || pending === 'break-end'}
                  onPress={() => act(current.status === 'ON_BREAK' ? 'break-end' : 'break-start')} />
                <AppButton title="Check out" variant="outline" disabled={busy || missingAnchor}
                  loading={pending === 'check-out'} onPress={() => act('check-out')} />
              </>
            )}
          </View>}
          {upcoming && <View style={styles.section}>
            <Text style={styles.status}>Next reserved shift</Text>
            <Text style={styles.body}>{attendanceTimeLabel(upcoming.startsAt)}</Text>
            <Text style={styles.body}>{shiftTimeLabel(upcoming.startsAt, upcoming.endsAt)}</Text>
          </View>}
          {(canCheckIn || upcoming) && <Text style={styles.body}>Check-in opens 15 minutes before the shift starts.</Text>}
        </>
      )}
      <AppButton title="My Shifts" variant="text" onPress={onMyShifts} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, padding: 16, marginTop: 16 },
  section: { gap: 8, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 8 },
  title: { ...theme.typography.subheading, fontWeight: '600', color: theme.colors.text },
  status: { ...theme.typography.body, fontWeight: '600', color: theme.colors.primary },
  body: { ...theme.typography.body, color: theme.colors.text },
});
