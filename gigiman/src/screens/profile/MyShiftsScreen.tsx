import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, AppState, Pressable, RefreshControl,
  ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import AppHeader from '@/components/AppHeader';
import AppButton from '@/components/ui/AppButton';
import { Card } from '@/components/ui/Card';
import { AuthContext } from '@/context/AuthContext';
import { useProviderBooking } from '@/context/ProviderBookingContext';
import { useShiftAttendance } from '@/hooks/useShiftAttendance';
import AttendanceDetails from '@/components/AttendanceDetails';
import { SalaryEntryCard } from '@/components/profile/SalaryEntryCard';
import { hasSalaryExperience, useSalarySummary } from '@/context/SalarySession';
import { paiseLabel, salaryShiftRate, type ShiftRate } from '@/api/salary.api';
import { socket } from '@/socket/socket';
import { theme } from '@/theme/theme';
import { UserRole } from '@/utils/enums/CommonEnum';
import {
  describeShiftError, shiftReservationsApi, ShiftOccurrence, ShiftReservation, ShiftWindow,
} from '@/api/shiftReservations.api';
import {
  attendanceTimeLabel, cancellationClosed, cancellationCutoff, durationLabel, istDate, shiftDateLabel, shiftMinutes,
  shiftTimeLabel, summarizeReservations, windowDates,
} from '@/utils/shiftReservations';
import ShiftManagementScreen from './ShiftManagementScreen';

type Snapshot = { shifts: ShiftOccurrence[]; reservations: ShiftReservation[]; window: ShiftWindow };
type ShiftAction = { kind: 'reserve'; shift: ShiftOccurrence } | { kind: 'cancel'; reservation: ShiftReservation };
const kinds = { REGULAR: 'Regular', SPECIAL: 'Special', FESTIVAL: 'Festival' };

export default function ShiftEntryScreen({ navigation }: { navigation: { canGoBack(): boolean; goBack(): void } }) {
  const { userRole, userToken } = useContext(AuthContext);
  return userRole === UserRole.SINGLE_EMPLOYEE
    ? <MyShiftsScreen key={userToken} navigation={navigation} />
    : <ShiftManagementScreen navigation={navigation} />;
}

function MyShiftsScreen({ navigation }: { navigation: { canGoBack(): boolean; goBack(): void } }) {
  const { userToken } = useContext(AuthContext);
  const { report } = useSalarySummary();
  const [tab, setTab] = useState<'available' | 'reserved'>('available');
  const [selectedDate, setSelectedDate] = useState<string>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const attendance = useShiftAttendance(!!snapshot);
  const { operationalAvailability: { refreshAfterReservationChange } } = useProviderBooking();
  const [disabled, setDisabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [feedback, setFeedback] = useState<string>();
  const [pending, setPending] = useState<string>();
  const [needsReview, setNeedsReview] = useState(false);
  const confirming = useRef(false);
  const submitting = useRef(false);
  const request = useRef(0);
  const focused = useRef(false);
  const inFlight = useRef<Promise<Snapshot | null> | null>(null);
  const mounted = useRef(true);
  const [, setCutoffClock] = useState(0);

  useEffect(() => {
    const now = Date.now();
    const cutoff = Math.min(...(snapshot?.reservations ?? [])
      .filter(item => item.status === 'RESERVED')
      .map(item => cancellationCutoff(item.startsAt))
      .filter(value => value >= now));
    if (!Number.isFinite(cutoff)) return;
    const timer = setTimeout(() => setCutoffClock(Date.now()), Math.min(cutoff - now + 1, 2_147_483_647));
    return () => clearTimeout(timer);
  });

  const refresh = useCallback((force = false): Promise<Snapshot | null> => {
    if (!focused.current) return Promise.resolve(null);
    if (!force && submitting.current) return inFlight.current ?? Promise.resolve(null);
    if (!force && inFlight.current) return inFlight.current;
    const current = ++request.current;
    setLoading(true);
    setError(undefined);
    const load = (async () => {
      try {
        const [available, reservations] = await Promise.all([
          shiftReservationsApi.occurrences(),
          shiftReservationsApi.reservations(),
        ]);
        if (current !== request.current) return null;
        const next = { shifts: available.data, window: available.window, reservations };
        setDisabled(false);
        setSnapshot(next);
        setSelectedDate(previous =>
          previous && previous >= next.window.from && previous <= next.window.to ? previous : next.window.from
        );
        return next;
      } catch (cause) {
        if (current !== request.current) return null;
        const failure = describeShiftError(cause);
        setDisabled(failure.disabled);
        if (failure.disabled || failure.blocked) setSnapshot(undefined);
        if (!failure.disabled) setError(failure.message);
        return null;
      } finally {
        if (current === request.current) {
          inFlight.current = null;
          setLoading(false);
        }
      }
    })();
    inFlight.current = load;
    return load;
  }, []);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    void refresh();
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    const reconnect = () => { if (AppState.currentState === 'active') void refresh(); };
    socket.on('connect', reconnect);
    return () => {
      focused.current = false;
      foreground.remove();
      socket.off('connect', reconnect);
    };
  }, [refresh]));

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current++;
      inFlight.current = null;
    };
  }, []);

  const reload = async () => {
    if (tab === 'reserved') void attendance.reload();
    if (await refresh()) {
      setNeedsReview(false);
      if (needsReview) setFeedback('Reservations refreshed. Check My Reservations before submitting again.');
    }
  };

  const mutate = async (action: ShiftAction) => {
    if (submitting.current || !focused.current) return;
    const reserve = action.kind === 'reserve';
    const id = reserve ? action.shift._id : action.reservation._id;
    if (reserve ? Date.parse(action.shift.startsAt) <= Date.now() : cancellationClosed(action.reservation.startsAt)) {
      setFeedback(reserve ? 'This shift has already started.' : 'Cancellation closes two hours before the shift starts.');
      void refresh();
      return;
    }

    submitting.current = true;
    setPending(id);
    setFeedback(undefined);
    const refreshAfterCancellation = () => Promise.all([attendance.refresh(true), refreshAfterReservationChange()]);
    try {
      if (reserve) {
        const reservation = await shiftReservationsApi.reserve(id);
        if (!mounted.current) return;
        setSnapshot(previous => previous && ({
          ...previous,
          shifts: previous.shifts.filter(shift => shift._id !== id),
          reservations: [reservation, ...previous.reservations.filter(item => item._id !== reservation._id)],
        }));
        setFeedback('Shift reserved. View it in My Reservations.');
      } else {
        const cancelled = await shiftReservationsApi.cancel(id);
        if (!mounted.current) return;
        setSnapshot(previous => previous && ({
          ...previous,
          reservations: previous.reservations.map(item => item._id === id ? { ...item, ...cancelled } : item),
        }));
        setFeedback('Reservation cancelled.');
        await Promise.all([refresh(true), refreshAfterCancellation()]);
        return;
      }
      await refresh(true);
    } catch (cause) {
      if (!mounted.current) return;
      const failure = describeShiftError(cause);
      if (failure.uncertain) {
        const latest = await refresh(true);
        if (!mounted.current) return;
        const confirmed = latest?.reservations.some(item => reserve
          ? item.occurrenceId === id && item.status === 'RESERVED'
          : item._id === id && item.status === 'CANCELLED');
        setNeedsReview(!confirmed);
        setFeedback(confirmed
          ? reserve ? 'The server confirmed your reservation.' : 'The server confirmed your cancellation.'
          : 'The server did not confirm the request. Refresh My Reservations before trying again.');
        if (confirmed && !reserve) await refreshAfterCancellation();
      } else {
        setFeedback(!reserve && !failure.disabled && !failure.blocked
          ? `${failure.message} Your reservation stays in place unless the server confirms cancellation.`
          : failure.message);
        await refresh(true);
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setPending(undefined);
    }
  };

  const confirm = (action: ShiftAction) => {
    if (confirming.current || submitting.current || loading || error || needsReview) return;
    confirming.current = true;
    const close = () => { confirming.current = false; };
    const reserve = action.kind === 'reserve';
    Alert.alert(
      reserve ? 'Reserve shift?' : 'Request cancellation?',
      reserve
        ? `${action.shift.name}\n${shiftDateLabel(action.shift.serviceDate)} · ${shiftTimeLabel(action.shift.startsAt, action.shift.endsAt)}`
        : 'Cancellation requires verification of customer commitments. Keep this shift unless the server confirms cancellation.',
      [
        { text: reserve ? 'Go back' : 'Keep reservation', style: 'cancel', onPress: close },
        { text: reserve ? 'Reserve shift' : 'Request cancellation', onPress: () => {
          close();
          void mutate(action);
        } },
      ],
      { cancelable: true, onDismiss: close },
    );
  };

  if (disabled && !loading) return <ShiftManagementScreen navigation={navigation} />;

  const dates = snapshot ? windowDates(snapshot.window) : [];
  const reservations = snapshot?.reservations ?? [];
  const attendanceById = new Map(attendance.records.map(record => [record.reservationId, record]));
  const totals = summarizeReservations(reservations);
  const grouped = new Map<string, ShiftReservation[]>();
  for (const reservation of [...reservations].sort((a, b) => b.startsAt.localeCompare(a.startsAt))) {
    const date = istDate(reservation.startsAt);
    const group = grouped.get(date) ?? [];
    group.push(reservation);
    grouped.set(date, group);
  }
  const available = (snapshot?.shifts ?? []).filter(shift =>
    shift.serviceDate === selectedDate && !reservations.some(item =>
      item.occurrenceId === shift._id && item.status === 'RESERVED'
    )
  );
  const busy = !!pending || loading || !!error || needsReview;

  return (
    <View style={styles.screen}>
      <AppHeader title="My Shifts" showBack={navigation.canGoBack()} onBackPress={() => navigation.goBack()} />
      {snapshot && (
        <View style={styles.tabs} accessibilityRole="tablist">
          {(['available', 'reserved'] as const).map(value => (
            <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: tab === value }}
              onPress={() => setTab(value)} style={[styles.tab, tab === value && styles.selected]}>
              <Text style={[styles.tabText, tab === value && styles.selectedText]}>
                {value === 'available' ? 'Available Shifts' : 'My Reservations'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {snapshot && tab === 'available' && (
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dates}>
            {dates.map(date => (
              <Pressable key={date} accessibilityRole="button" accessibilityState={{ selected: date === selectedDate }}
                onPress={() => setSelectedDate(date)} style={[styles.date, date === selectedDate && styles.selected]}>
                <Text style={[styles.tabText, date === selectedDate && styles.selectedText]}>{shiftDateLabel(date)}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}
      <ScrollView contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading && !!snapshot} onRefresh={() => void reload()} />}>
        <SalaryEntryCard location="shifts" />
        {feedback && <Text accessibilityLiveRegion="polite" style={styles.message}>{feedback}</Text>}
        {error && <Card style={styles.card}>
          <Text accessibilityLiveRegion="polite" style={styles.body}>{error}</Text>
        </Card>}
        {(error || needsReview) && <AppButton title="Refresh shifts" variant="outline"
          disabled={loading || !!pending} onPress={() => void reload()} />}
        {loading && !snapshot && <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Loading shifts" />}
        {snapshot && tab === 'available' && (
          available.length ? available.map(shift => {
            const unavailable = Date.parse(shift.startsAt) <= Date.now() || shift.availableCapacity === 0;
            return (
              <Card key={shift._id} style={styles.card}>
                <ShiftDetails shift={shift} startsAt={shift.startsAt} endsAt={shift.endsAt} />
                <Text style={styles.body}>
                  {shift.capacity === null ? 'Unlimited capacity' : `${shift.availableCapacity} of ${shift.capacity} spots available`}
                </Text>
                <AppButton title={unavailable ? 'Unavailable' : 'Reserve shift'} disabled={busy || unavailable}
                  loading={pending === shift._id} onPress={() => confirm({ kind: 'reserve', shift })} />
              </Card>
            );
          }) : <Text style={styles.body}>No shifts available on this date.</Text>
        )}
        {snapshot && tab === 'reserved' && (
          <>
            <Card style={styles.card}>
              <Text style={styles.title}>{totals.count} reserved {totals.count === 1 ? 'shift' : 'shifts'}</Text>
              <Text style={styles.body}>{durationLabel(totals.minutes)} reserved across your reservations</Text>
            </Card>
            {!reservations.length && <Text style={styles.body}>You have no reservations yet.</Text>}
            {attendance.disabled && <Text style={styles.body}>Shift attendance is currently unavailable.</Text>}
            {attendance.loading && <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Loading attendance" />}
            {attendance.error && <Card style={styles.card}>
              <Text accessibilityLiveRegion="polite" style={styles.body}>{attendance.error}</Text>
              <AppButton title="Retry attendance" variant="outline" onPress={() => void attendance.reload()} />
            </Card>}
            {[...grouped].map(([date, items]) => (
              <View key={date} style={styles.group}>
                <Text accessibilityRole="header" style={styles.title}>{shiftDateLabel(date)}</Text>
                {items.map(reservation => {
                  const reserved = reservation.status === 'RESERVED';
                  const record = reserved ? attendanceById.get(reservation._id) : undefined;
                  const closed = cancellationClosed(reservation.startsAt);
                  const cutoff = closed ? null : new Date(cancellationCutoff(reservation.startsAt)).toISOString();
                  const attendanceBlocksCancellation = !!record?.checkedInAt || attendance.records.some(item =>
                    item.status === 'CHECKED_IN' || item.status === 'ON_BREAK');
                  return (
                    <Card key={reservation._id} style={styles.card}>
                      <Text style={styles.status}>{reserved ? 'Reserved' : 'Cancelled'}</Text>
                      <ShiftDetails shift={reservation.occurrence} startsAt={reservation.startsAt} endsAt={reservation.endsAt} />
                      {reserved && reservation.occurrenceId && userToken && hasSalaryExperience(report) &&
                        <ConfiguredRate key={reservation.occurrenceId} occurrenceId={reservation.occurrenceId} session={userToken} />}
                      {record && <AttendanceDetails record={record} />}
                      {reserved && <Text style={styles.body}>{cutoff
                        ? `Cancellation closes at ${attendanceTimeLabel(cutoff)} on ${shiftDateLabel(istDate(cutoff))} (two hours before the start). ${attendanceBlocksCancellation ? 'Attendance prevents cancellation.' : 'The server checks customer commitments.'}`
                        : 'Cancellation closed two hours before the shift started.'}</Text>}
                      {reserved && !closed && !attendanceBlocksCancellation && (
                        <AppButton title="Request cancellation" variant="outline" disabled={busy}
                          loading={pending === reservation._id} onPress={() => confirm({ kind: 'cancel', reservation })} />
                      )}
                    </Card>
                  );
                })}
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function ConfiguredRate({ occurrenceId, session }: { occurrenceId: string; session: string }) {
  const focused = useIsFocused();
  const [opened, setOpened] = useState(false);
  const [revision, setRevision] = useState(0);
  const [rate, setRate] = useState<ShiftRate>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!opened || !focused) return;
    const controller = new AbortController();
    setLoading(true);
    setRate(undefined);
    setFailed(false);
    void salaryShiftRate(occurrenceId, session, controller.signal).then(preview => {
      if (!controller.signal.aborted) setRate(preview);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [focused, occurrenceId, opened, revision, session]);
  return (
    <View>
      <AppButton title={opened ? 'Hide configured rate' : 'Show configured service rate'} variant="outline"
        onPress={() => setOpened(value => !value)} />
      {opened && loading && <ActivityIndicator accessibilityLabel="Loading configured service rate" />}
      {opened && failed && (
        <>
          <Text style={styles.body}>Configured service rate is unavailable.</Text>
          <AppButton title="Retry rate preview" variant="outline" onPress={() => setRevision(value => value + 1)} />
        </>
      )}
      {opened && rate?.status === 'CONFIGURED' && (
        <>
          <Text style={styles.body}>Configured service rate per completed hour. The applicable rate is confirmed at booking admission.</Text>
          {rate.windows.map(window => (
            <Text key={window.from} style={styles.body}>{shiftTimeLabel(window.from, window.to)} IST · {paiseLabel(window.ratePaisePerHour)} per hour</Text>
          ))}
        </>
      )}
      {opened && rate && rate.status !== 'CONFIGURED' && (
        <Text style={styles.body}>{rate.status === 'NO_ENROLLMENT' ? 'No enrollment covers this shift.' :
          rate.status === 'MISSING_RATE' ? 'Configured rates do not cover the full shift.' : 'Configured service rate is unavailable.'}</Text>
      )}
    </View>
  );
}

function ShiftDetails({ shift, startsAt, endsAt }: { shift: ShiftOccurrence | null; startsAt: string; endsAt: string }) {
  const incentive = shift?.incentive;
  return (
    <>
      <Text style={styles.title}>{shift?.name ?? 'Shift'}</Text>
      {shift && <Text style={styles.status}>{kinds[shift.kind]}</Text>}
      <Text style={styles.body}>{shiftTimeLabel(startsAt, endsAt)} · {durationLabel(shiftMinutes(startsAt, endsAt))}</Text>
      <Text style={styles.body}>{incentive
        ? `Configured incentive ${new Intl.NumberFormat('en-IN', { style: 'currency', currency: incentive.currency }).format(incentive.hourlyAmount)} per hour`
        : shift ? 'No incentive configured' : 'Incentive details unavailable'}</Text>
      {!!incentive?.note && <Text style={styles.body}>{incentive.note}</Text>}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 16 },
  tab: { flex: 1, minHeight: 48, padding: 10, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: theme.colors.surface },
  selected: { backgroundColor: theme.colors.primary },
  tabText: { ...theme.typography.body, fontWeight: '600', color: theme.colors.primary, textAlign: 'center' },
  selectedText: { color: theme.colors.surface },
  dates: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  date: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 12, backgroundColor: theme.colors.surface },
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  card: { gap: 8, padding: 16 },
  group: { gap: 12 },
  title: { ...theme.typography.subheading, color: theme.colors.text, fontWeight: '600' },
  body: { ...theme.typography.body, color: theme.colors.text },
  status: { ...theme.typography.caption, color: theme.colors.primary, fontWeight: '700' },
  message: { ...theme.typography.body, color: theme.colors.primary, padding: 12, backgroundColor: theme.colors.surface, borderRadius: 12 },
});
