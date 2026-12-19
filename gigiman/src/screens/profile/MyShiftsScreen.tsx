import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, AppState, Pressable, RefreshControl,
  ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import AppHeader from '@/components/AppHeader';
import AppButton from '@/components/ui/AppButton';
import { Card } from '@/components/ui/Card';
import { AuthContext } from '@/context/AuthContext';
import { useProviderBooking } from '@/context/ProviderBookingContext';
import { useShiftAttendance } from '@/hooks/useShiftAttendance';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import AttendanceDetails from '@/components/AttendanceDetails';
import { SalaryEntryCard } from '@/components/profile/SalaryEntryCard';
import { LanguageButton } from '@/components/profile/ServiceProgress';
import { AvailableShiftCard, slotVisuals } from '@/components/shifts/AvailableShiftCard';
import { ReservationCard } from '@/components/shifts/ReservationCard';
import { ShiftBookingModal } from '@/components/shifts/ShiftBookingModal';
import { ShiftSkeleton } from '@/components/shifts/ShiftSkeleton';
import { hasSalaryExperience, useSalarySummary } from '@/context/SalarySession';
import { paiseLabel, salaryShiftRate, type ShiftRate } from '@/api/salary.api';
import { socket } from '@/socket/socket';
import { theme } from '@/theme/theme';
import { UserRole } from '@/utils/enums/CommonEnum';
import type { AttendanceAction, AttendanceRecord } from '@/api/shiftAttendance.api';
import {
  describeShiftError, shiftReservationsApi, ShiftOccurrence, ShiftReservation, ShiftWindow,
} from '@/api/shiftReservations.api';
import { effectiveEndMs, isActiveOpenAttendance, selectAttendance } from '@/utils/shiftAttendance';
import {
  cancellationClosed, cancellationCutoff, classifyShiftSlot, durationLabelLocalized,
  findNextBookingDate, istDate, partitionReservations, shiftDateLabelLocalized,
  shiftDatePartsLocalized, shiftMinutes, shiftTimeRangeLocalized, windowDates,
  type ReservationFilter,
} from '@/utils/shiftReservations';
import ShiftManagementScreen from './ShiftManagementScreen';

type Snapshot = { shifts: ShiftOccurrence[]; reservations: ShiftReservation[]; window: ShiftWindow };
type ShiftAction = { kind: 'reserve'; shift: ShiftOccurrence } | { kind: 'cancel'; reservation: ShiftReservation };

export default function ShiftEntryScreen({ navigation }: { navigation: { canGoBack(): boolean; goBack(): void; getState?: () => { type?: string } } }) {
  const { userRole, userToken } = useContext(AuthContext);
  return userRole === UserRole.SINGLE_EMPLOYEE
    ? <MyShiftsScreen key={userToken} navigation={navigation} />
    : <ShiftManagementScreen navigation={navigation} />;
}

function MyShiftsScreen({ navigation }: { navigation: { canGoBack(): boolean; goBack(): void; getState?: () => { type?: string } } }) {
  const { t, i18n } = useTranslation('provider');
  const lang = i18n.language;
  const reducedMotion = useReducedMotion();
  const { userToken } = useContext(AuthContext);
  const { report } = useSalarySummary();
  const salaryPreviewAvailable = hasSalaryExperience(report);
  const [tab, setTab] = useState<'available' | 'reserved'>('available');
  const [filter, setFilter] = useState<ReservationFilter>('upcoming');
  const [selectedDate, setSelectedDate] = useState<string>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const attendance = useShiftAttendance(!!snapshot);
  const { operationalAvailability } = useProviderBooking();
  const { mode: availabilityMode, availability, refresh: refreshAvailability, refreshAfterReservationChange } = operationalAvailability;
  const [disabled, setDisabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean }>();
  const [bookedConfirmation, setBookedConfirmation] = useState<ShiftReservation | null>(null);
  const [confirmShift, setConfirmShift] = useState<ShiftOccurrence | null>(null);
  const [pending, setPending] = useState<string>();
  const [needsReview, setNeedsReview] = useState(false);
  const confirming = useRef(false);
  const submitting = useRef(false);
  const request = useRef(0);
  const focused = useRef(false);
  const inFlight = useRef<Promise<Snapshot | null> | null>(null);
  const mounted = useRef(true);
  const [, setCutoffClock] = useState(0);

  const tabFade = useRef(new Animated.Value(1)).current;
  const datePulse = useRef(new Animated.Value(1)).current;
  const successAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      tabFade.setValue(1);
      return;
    }
    tabFade.setValue(0.35);
    Animated.timing(tabFade, { toValue: 1, duration: 180, useNativeDriver: true }).start();
  }, [tab, filter, tabFade, reducedMotion]);

  useEffect(() => {
    if (reducedMotion) {
      datePulse.setValue(1);
      return;
    }
    datePulse.setValue(0.75);
    Animated.timing(datePulse, { toValue: 1, duration: 160, useNativeDriver: true }).start();
  }, [selectedDate, datePulse, reducedMotion]);

  useEffect(() => {
    if (!bookedConfirmation) {
      successAnim.setValue(0);
      return;
    }
    if (reducedMotion) {
      successAnim.setValue(1);
      return;
    }
    successAnim.setValue(0.2);
    Animated.timing(successAnim, { toValue: 1, duration: 220, useNativeDriver: true }).start();
  }, [bookedConfirmation, successAnim, reducedMotion]);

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
        if (!failure.disabled) setError(t(failure.messageKey));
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
  }, [t]);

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
      if (needsReview) setFeedback({ text: t('shiftRefreshedNotice') });
    }
  };

  const mutate = async (action: ShiftAction) => {
    if (submitting.current || !focused.current) return;
    const reserve = action.kind === 'reserve';
    const id = reserve ? action.shift._id : action.reservation._id;
    if (reserve ? Date.parse(action.shift.startsAt) <= Date.now() : cancellationClosed(action.reservation.startsAt)) {
      setConfirmShift(null);
      setFeedback({ text: t(reserve ? 'shiftErrStartedOrExpired' : 'shiftErrCutoff'), isError: true });
      void refresh();
      return;
    }

    submitting.current = true;
    setPending(id);
    setFeedback(undefined);
    if (reserve) setBookedConfirmation(null);
    const refreshAfterCancellation = () => Promise.all([attendance.refresh(true), refreshAfterReservationChange()]);
    try {
      if (reserve) {
        const reservation = await shiftReservationsApi.reserve(id);
        if (!mounted.current) return;
        setConfirmShift(null);
        setSnapshot(previous => previous && ({
          ...previous,
          shifts: previous.shifts.filter(shift => shift._id !== id),
          reservations: [reservation, ...previous.reservations.filter(item => item._id !== reservation._id)],
        }));
        setBookedConfirmation(reservation);
        await Promise.all([refresh(true), attendance.refresh(true), refreshAfterReservationChange()]);
        return;
      } else {
        const cancelled = await shiftReservationsApi.cancel(id);
        if (!mounted.current) return;
        setSnapshot(previous => previous && ({
          ...previous,
          reservations: previous.reservations.map(item => item._id === id ? { ...item, ...cancelled } : item),
        }));
        setFeedback({ text: t('cancelSuccessMsg') });
        await Promise.all([refresh(true), refreshAfterCancellation()]);
        return;
      }
    } catch (cause) {
      if (!mounted.current) return;
      if (reserve) setConfirmShift(null);
      const failure = describeShiftError(cause);
      if (failure.uncertain) {
        const latest = await refresh(true);
        if (!mounted.current) return;
        const confirmed = latest?.reservations.some(item => reserve
          ? item.occurrenceId === id && item.status === 'RESERVED'
          : item._id === id && item.status === 'CANCELLED');
        setNeedsReview(!confirmed);
        setFeedback({
          text: t(confirmed
            ? (reserve ? 'shiftConfirmedByServerReserve' : 'shiftConfirmedByServerCancel')
            : (reserve ? 'shiftErrUncertainReserve' : 'shiftErrUncertainCancel')),
          isError: !confirmed,
        });
        if (confirmed && !reserve) await refreshAfterCancellation();
      } else {
        setFeedback({ text: t(failure.messageKey), isError: true });
        await refresh(true);
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setPending(undefined);
    }
  };

  const openBookingConfirm = (shift: ShiftOccurrence) => {
    if (submitting.current || loading || error || needsReview) return;
    setConfirmShift(shift);
  };

  const confirmCancel = (reservation: ShiftReservation) => {
    if (confirming.current || submitting.current || loading || error || needsReview) return;
    confirming.current = true;
    const close = () => { confirming.current = false; };
    Alert.alert(
      t('cancelConfirmTitle'),
      t('cancelConfirmBody'),
      [
        { text: t('keepShiftAction'), style: 'cancel', onPress: close },
        { text: t('confirmCancelAction'), onPress: () => { close(); void mutate({ kind: 'cancel', reservation }); } },
      ],
      { cancelable: true, onDismiss: close },
    );
  };

  const handleAttendanceAction = (target: AttendanceRecord, action: AttendanceAction) => {
    if (!target || attendance.loading || !!attendance.pending || !!attendance.error || attendance.needsReview || confirming.current) return;
    const missingAnchor = action !== 'check-in' && availabilityMode === 'v2' &&
      (!!availability?.attendanceExpired || target.reservationId !== availability?.attendanceReservationId);
    if (missingAnchor) return;
    const send = async () => {
      await attendance.submit(target, action);
      if (availabilityMode !== 'legacy') await refreshAvailability();
    };
    if (action === 'check-out' && Date.now() < effectiveEndMs(target)) {
      confirming.current = true;
      const close = () => { confirming.current = false; };
      Alert.alert(
        t('earlyCheckOutTitle'),
        t('earlyCheckOutBody'),
        [
          { text: t('stayCheckedIn'), style: 'cancel', onPress: close },
          { text: t('end'), onPress: () => { close(); void send(); } },
        ],
        { cancelable: true, onDismiss: close },
      );
      return;
    }
    void send();
  };

  if (disabled && !loading) return <ShiftManagementScreen navigation={navigation} />;

  const now = Date.now();
  const availabilityHint = {
    attendanceReservationId: availability?.attendanceReservationId,
    attendanceExpired: availability?.attendanceExpired,
  };
  const todayDate = snapshot?.window.from ?? istDate(now);
  const dates = snapshot ? windowDates(snapshot.window) : [];
  const reservations = snapshot?.reservations ?? [];
  const attendanceById = new Map(attendance.records.map(record => [record.reservationId, record]));

  const attendanceSelection = selectAttendance(attendance.records, now, availabilityHint);
  const activeAttendanceRecord = attendanceSelection.continuousAnchor ?? attendanceSelection.current;
  const activeAttendanceId = activeAttendanceRecord?.reservationId;
  const anyOpenAttendance = attendance.records.some(item => isActiveOpenAttendance(item, now, availabilityHint));

  useEffect(() => {
    if (!focused.current || !snapshot) return;
    const boundaries = attendance.records
      .filter(record => record.status === 'NOT_CHECKED_IN' || isActiveOpenAttendance(record, now, availabilityHint))
      .map(record => effectiveEndMs(record))
      .filter(time => Number.isFinite(time) && time > now);
    if (!boundaries.length) return;
    const next = Math.min(...boundaries);
    const timer = setTimeout(() => {
      void attendance.refresh(true);
      if (availabilityMode !== 'legacy') void refreshAvailability();
    }, Math.min(next - now, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [attendance.records, availability?.attendanceExpired, availability?.attendanceReservationId, availabilityMode, now, refreshAvailability, snapshot]);

  const partitioned = partitionReservations(reservations, todayDate, now);
  const visibleReservations = partitioned[filter];
  const scopeSummary = partitioned.totals[filter];
  const scopeTextKey = filter === 'today' ? 'scopeToday' : filter === 'past' ? 'scopePast' : 'scopeUpcoming';

  const grouped = new Map<string, ShiftReservation[]>();
  for (const reservation of visibleReservations) {
    const date = istDate(reservation.startsAt);
    const group = grouped.get(date) ?? [];
    group.push(reservation);
    grouped.set(date, group);
  }

  const available = (snapshot?.shifts ?? [])
    .filter(shift =>
      shift.serviceDate === selectedDate &&
      !reservations.some(item => item.occurrenceId === shift._id && item.status === 'RESERVED'),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

  const { nextDate, nextAvailableDate } = findNextBookingDate(selectedDate, dates, snapshot?.shifts ?? [], reservations, now);
  const busy = !!pending || loading || !!error || needsReview;

  return (
    <View style={styles.screen}>
      <AppHeader
        title={t('shifts')}
        subtitle={t('shiftsSubtitle')}
        backgroundColor="#F4F7F4"
        showBack={navigation.getState?.()?.type === 'stack' && navigation.canGoBack()}
        onBackPress={() => navigation.goBack()}
      />

      {snapshot && (
        <View style={styles.tabBarWrap}>
          <View style={styles.tabs} accessibilityRole="tablist">
            {(['available', 'reserved'] as const).map(value => {
              const active = tab === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setTab(value)}
                  style={[styles.tab, active && styles.tabSelected]}
                >
                  <Ionicons
                    name={value === 'available' ? 'calendar-outline' : 'briefcase-outline'}
                    size={18}
                    color={active ? '#FFFFFF' : '#033921'}
                  />
                  <Text style={[styles.tabText, active && styles.tabTextSelected]}>
                    {value === 'available' ? t('bookShiftsTab') : t('myShiftsTab')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      {snapshot && tab === 'available' && (
        <View style={styles.dateStripWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dates}>
            {dates.map(date => {
              const isSelected = date === selectedDate;
              const isToday = date === todayDate;
              const parts = shiftDatePartsLocalized(date, lang);
              return (
                <Pressable
                  key={date}
                  accessibilityRole="button"
                  accessibilityLabel={shiftDateLabelLocalized(date, lang)}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => setSelectedDate(date)}
                  style={[styles.datePill, isSelected && styles.datePillSelected]}
                >
                  <Text style={[styles.dateWeekday, isSelected && styles.dateTextSelected]}>
                    {isToday ? t('today') : parts.weekday}
                  </Text>
                  <Text style={[styles.dateDay, isSelected && styles.dateTextSelected]}>{parts.day}</Text>
                  <Text style={[styles.dateMonth, isSelected && styles.dateTextSelected]}>{parts.month}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading && !!snapshot} onRefresh={() => void reload()} />}
      >
        <View style={styles.topUtilityRow}>
          <View style={{ flex: 1 }} />
          <LanguageButton />
        </View>

        <SalaryEntryCard location="shifts" />

        {bookedConfirmation && (
          <Animated.View style={[styles.successCard, { opacity: reducedMotion ? 1 : successAnim }]}>
            <View style={styles.successHeader}>
              <Ionicons name="checkmark-circle" size={24} color="#065F46" />
              <View style={{ flex: 1 }}>
                <Text style={styles.successTitle}>{t('bookingSuccessTitle')}</Text>
                <Text style={styles.successBody}>{t('bookingSuccessBody')}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={t('ok')} onPress={() => setBookedConfirmation(null)}>
                <Ionicons name="close" size={20} color="#065F46" />
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setBookedConfirmation(null);
                setFilter('upcoming');
                setTab('reserved');
              }}
              style={styles.successCta}
            >
              <Text style={styles.successCtaText}>{t('viewInMyShifts')}</Text>
              <Ionicons name="chevron-forward" size={16} color="#FFFFFF" />
            </Pressable>
          </Animated.View>
        )}

        {feedback && (
          <View style={[styles.feedbackCard, feedback.isError && styles.feedbackError]}>
            <Ionicons
              name={feedback.isError ? 'alert-circle-outline' : 'information-circle-outline'}
              size={20}
              color={feedback.isError ? '#991B1B' : '#065F46'}
            />
            <Text accessibilityLiveRegion="polite" style={[styles.feedbackText, feedback.isError && styles.feedbackErrorText]}>
              {feedback.text}
            </Text>
          </View>
        )}

        {error && (
          <Card style={styles.errorCard}>
            <Text accessibilityLiveRegion="polite" style={styles.body}>{error}</Text>
          </Card>
        )}

        {(error || needsReview) && (
          <AppButton
            title={t('refreshShiftsBtn')}
            variant="outline"
            disabled={loading || !!pending}
            onPress={() => void reload()}
          />
        )}

        {loading && !snapshot && <ShiftSkeleton />}

        {snapshot && tab === 'available' && (
          <Animated.View style={[styles.tabBody, { opacity: reducedMotion ? 1 : datePulse }]}>
            {selectedDate && (
              <Text style={styles.sectionHeader}>{shiftDateLabelLocalized(selectedDate, lang, true)}</Text>
            )}
            {available.length > 0 ? (
              available.map(shift => (
                <AvailableShiftCard
                  key={shift._id}
                  shift={shift}
                  disabled={busy}
                  loading={pending === shift._id}
                  hasSalaryPreview={salaryPreviewAvailable}
                  onBook={openBookingConfirm}
                />
              ))
            ) : (
              <View style={styles.emptyCard}>
                <View style={styles.emptyIcon}>
                  <Ionicons name="calendar-clear-outline" size={28} color="#075331" />
                </View>
                <Text style={styles.emptyTitle}>{t('noShiftsOnDate')}</Text>
                <Text style={styles.emptyBody}>{t('noShiftsHint')}</Text>
                {nextDate ? (
                  <View style={styles.emptyActions}>
                    <AppButton
                      title={`${t('checkNextDay')} (${shiftDateLabelLocalized(nextDate, lang)})`}
                      onPress={() => setSelectedDate(nextDate)}
                    />
                    {nextAvailableDate && nextAvailableDate !== nextDate && (
                      <AppButton
                        title={`${t('jumpNextAvailable')} (${shiftDateLabelLocalized(nextAvailableDate, lang)})`}
                        variant="outline"
                        onPress={() => setSelectedDate(nextAvailableDate)}
                      />
                    )}
                  </View>
                ) : (
                  <Text style={styles.mutedNote}>{t('endOfBookingWindow')}</Text>
                )}
              </View>
            )}
          </Animated.View>
        )}

        {snapshot && tab === 'reserved' && (
          <Animated.View style={[styles.tabBody, { opacity: reducedMotion ? 1 : tabFade }]}>
            {partitioned.nearestUpcoming && (
              <View style={styles.heroUpcoming}>
                <View style={styles.heroTop}>
                  <View style={styles.heroBadge}>
                    <Ionicons
                      name={slotVisuals[classifyShiftSlot(partitioned.nearestUpcoming.startsAt, partitioned.nearestUpcoming.occurrence?.kind ?? 'REGULAR')].icon}
                      size={16}
                      color="#033921"
                    />
                    <Text style={styles.heroBadgeText}>{t('nearestUpcomingTitle')}</Text>
                  </View>
                  <Text style={styles.heroDate}>
                    {shiftDateLabelLocalized(istDate(partitioned.nearestUpcoming.startsAt), lang)}
                  </Text>
                </View>
                <Text style={styles.heroName}>{partitioned.nearestUpcoming.occurrence?.name ?? 'Shift'}</Text>
                <Text style={styles.heroTime}>
                  {shiftTimeRangeLocalized(partitioned.nearestUpcoming.startsAt, partitioned.nearestUpcoming.endsAt, lang, t('nextDay'))}
                  {' · '}
                  {durationLabelLocalized(shiftMinutes(partitioned.nearestUpcoming.startsAt, partitioned.nearestUpcoming.endsAt), lang)}
                </Text>
              </View>
            )}

            <View style={styles.filterRow} accessibilityRole="tablist">
              {(['upcoming', 'today', 'past'] as const).map(item => {
                const selected = filter === item;
                const key = item === 'upcoming' ? 'filterUpcoming' : item === 'today' ? 'filterToday' : 'filterPast';
                return (
                  <Pressable
                    key={item}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => setFilter(item)}
                    style={[styles.filterChip, selected && styles.filterChipSelected]}
                  >
                    <Text style={[styles.filterText, selected && styles.filterTextSelected]}>{t(key)}</Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.summaryCard}>
              <View style={styles.summaryMetrics}>
                <View style={styles.summaryStat}>
                  <Text style={styles.summaryNumber}>{scopeSummary.count}</Text>
                  <Text style={styles.summaryLabel}>
                    {scopeSummary.count === 1 ? t('reservedCountSingle') : t('reservedCountPlural')}
                  </Text>
                </View>
                <View style={styles.summaryDivider} />
                <View style={styles.summaryStat}>
                  <Text style={styles.summaryNumber}>{durationLabelLocalized(scopeSummary.minutes, lang)}</Text>
                  <Text style={styles.summaryLabel}>{t('reservedHoursLabel')}</Text>
                </View>
              </View>
              <Text style={styles.scopeText}>{t(scopeTextKey)}</Text>
            </View>

            {attendance.disabled && <Text style={styles.mutedNote}>{t('shiftAttendanceUnavailable')}</Text>}
            {attendance.loading && <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Loading attendance" />}
            {attendance.error && (
              <Card style={styles.errorCard}>
                <Text accessibilityLiveRegion="polite" style={styles.body}>{attendance.error}</Text>
                <AppButton title={t('retryAttendanceBtn')} variant="outline" onPress={() => void attendance.reload()} />
              </Card>
            )}
            {attendance.feedback && (
              <View style={styles.feedbackCard}>
                <Text accessibilityLiveRegion="polite" style={styles.feedbackText}>
                  {attendance.feedbackKey ? t(attendance.feedbackKey) : attendance.feedback}
                </Text>
              </View>
            )}

            {visibleReservations.length === 0 ? (
              <View style={styles.emptyCard}>
                <Ionicons name="calendar-outline" size={28} color="#075331" />
                <Text style={styles.emptyTitle}>
                  {t(filter === 'today' ? 'noTodayShifts' : filter === 'past' ? 'noPastShifts' : 'noUpcomingShifts')}
                </Text>
                {filter !== 'past' && (
                  <AppButton title={t('bookOneNow')} variant="outline" onPress={() => setTab('available')} />
                )}
              </View>
            ) : (
              [...grouped].map(([date, items]) => (
                <View key={date} style={styles.group}>
                  <Text accessibilityRole="header" style={styles.groupHeader}>
                    {shiftDateLabelLocalized(date, lang, filter === 'past')}
                  </Text>
                  {items.map(reservation => {
                    const reserved = reservation.status === 'RESERVED';
                    const record = reserved ? attendanceById.get(reservation._id) : undefined;
                    const carriedAnchor = record?.lifecycle === 'CONTINUATION' && attendanceSelection.continuousAnchor
                      ? attendanceSelection.continuousAnchor
                      : undefined;
                    const attendanceBlocksCancellation = !!record?.checkedInAt || anyOpenAttendance;
                    const actionTarget = carriedAnchor ?? record;
                    const isCurrentActive = !!actionTarget &&
                      actionTarget.reservationId === activeAttendanceId &&
                      isActiveOpenAttendance(actionTarget, now, availabilityHint);
                    const canCheckIn = !!record &&
                      !carriedAnchor &&
                      record.lifecycle !== 'CONTINUATION' &&
                      record.reservationId === attendanceSelection.current?.reservationId &&
                      record.status === 'NOT_CHECKED_IN';
                    const missingAnchor = !!actionTarget && availabilityMode === 'v2' &&
                      (!!availability?.attendanceExpired || actionTarget.reservationId !== availability?.attendanceReservationId);
                    const attendanceBusy = attendance.loading || !!attendance.pending || !!attendance.error || attendance.needsReview;

                    return (
                      <ReservationCard
                        key={reservation._id}
                        reservation={reservation}
                        record={record}
                        continuousAnchor={carriedAnchor}
                        availability={availabilityHint}
                        now={now}
                        canCheckIn={canCheckIn}
                        isCurrentActive={isCurrentActive}
                        attendanceBusy={attendanceBusy}
                        pendingAttendance={attendance.pending}
                        missingAnchor={missingAnchor}
                        cancelDisabled={busy}
                        cancelling={pending === reservation._id}
                        attendanceBlocksCancellation={attendanceBlocksCancellation}
                        onAttendanceAction={handleAttendanceAction}
                        onVerifyAttendance={() => { void refreshAvailability(); void attendance.reload(); }}
                        onCancel={confirmCancel}
                        rateSection={reserved && reservation.occurrenceId && userToken && salaryPreviewAvailable
                          ? <ConfiguredRate key={reservation.occurrenceId} occurrenceId={reservation.occurrenceId} session={userToken} />
                          : undefined}
                        attendanceDetailsSection={record ? <AttendanceDetails record={record} now={now} availability={availabilityHint} /> : undefined}
                      />
                    );
                  })}
                </View>
              ))
            )}
          </Animated.View>
        )}
      </ScrollView>

      <ShiftBookingModal
        visible={!!confirmShift}
        shift={confirmShift}
        submitting={!!confirmShift && pending === confirmShift._id}
        hasSalaryPreview={salaryPreviewAvailable}
        onConfirm={() => { if (confirmShift) void mutate({ kind: 'reserve', shift: confirmShift }); }}
        onClose={() => setConfirmShift(null)}
      />
    </View>
  );
}

function ConfiguredRate({ occurrenceId, session }: { occurrenceId: string; session: string }) {
  const { t, i18n } = useTranslation('provider');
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
    <View style={styles.rateWrap}>
      <AppButton title={opened ? t('configuredRateHide') : t('configuredRateShow')} variant="outline"
        onPress={() => setOpened(value => !value)} />
      {opened && loading && <ActivityIndicator accessibilityLabel="Loading configured service rate" color={theme.colors.primary} />}
      {opened && failed && (
        <>
          <Text style={styles.mutedNote}>{t('configuredRateUnavailable')}</Text>
          <AppButton title={t('retryRatePreview')} variant="outline" onPress={() => setRevision(value => value + 1)} />
        </>
      )}
      {opened && rate?.status === 'CONFIGURED' && (
        <View style={styles.rateBox}>
          <Text style={styles.mutedNote}>
            {i18n.language === 'ta'
              ? t('configuredRateDesc')
              : 'Configured service rate per completed hour. The applicable rate is confirmed at booking admission.'}
          </Text>
          {rate.windows.map(window => (
            <Text key={window.from} style={styles.rateWindow}>
              {shiftTimeRangeLocalized(window.from, window.to, i18n.language, t('nextDay'))} · {paiseLabel(window.ratePaisePerHour)} {t('perHour')}
            </Text>
          ))}
        </View>
      )}
      {opened && rate && rate.status !== 'CONFIGURED' && (
        <Text style={styles.mutedNote}>{rate.status === 'NO_ENROLLMENT' ? t('configuredRateNoEnrollment') :
          rate.status === 'MISSING_RATE' ? t('configuredRateMissing') : t('configuredRateUnavailable')}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F4F7F4' },
  tabBarWrap: { paddingHorizontal: 16, paddingBottom: 8 },
  tabs: { flexDirection: 'row', gap: 6, backgroundColor: '#E2ECE5', padding: 5, borderRadius: 16 },
  tab: {
    flex: 1, minHeight: 48, paddingHorizontal: 10, paddingVertical: 10,
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, borderRadius: 12,
  },
  tabSelected: { backgroundColor: '#033921' },
  tabText: { fontSize: 15, fontWeight: '700', color: '#033921', textAlign: 'center', flexShrink: 1 },
  tabTextSelected: { color: '#FFFFFF' },
  dateStripWrap: { paddingBottom: 4 },
  dates: { gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  datePill: {
    minWidth: 68, minHeight: 68, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16,
    backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#DCE8DF', alignItems: 'center', justifyContent: 'center', gap: 2,
  },
  datePillSelected: { backgroundColor: '#033921', borderColor: '#033921' },
  dateWeekday: { fontSize: 12, fontWeight: '600', color: '#4A6557' },
  dateDay: { fontSize: 18, fontWeight: '800', color: '#033921' },
  dateMonth: { fontSize: 12, fontWeight: '500', color: '#526B5D' },
  dateTextSelected: { color: '#FFFFFF' },
  content: { padding: 16, paddingTop: 6, paddingBottom: 32, gap: 14 },
  topUtilityRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  tabBody: { gap: 14 },
  sectionHeader: { fontSize: 16, fontWeight: '700', color: '#033921' },
  successCard: {
    backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 18, padding: 16, gap: 12,
  },
  successHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  successTitle: { fontSize: 17, fontWeight: '700', color: '#065F46' },
  successBody: { fontSize: 14, color: '#047857', marginTop: 2, lineHeight: 20 },
  successCta: {
    minHeight: 48, backgroundColor: '#033921', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
  },
  successCtaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  feedbackCard: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#EDF6EE',
    borderWidth: 1, borderColor: '#C5DDD0', padding: 12, borderRadius: 14,
  },
  feedbackError: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  feedbackText: { flex: 1, fontSize: 14, fontWeight: '600', color: '#033921', lineHeight: 20 },
  feedbackErrorText: { color: '#991B1B' },
  errorCard: { padding: 16, borderRadius: 16, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#FECACA', gap: 8 },
  emptyCard: {
    backgroundColor: '#FFFFFF', borderRadius: 20, padding: 22, alignItems: 'center', gap: 10,
    borderWidth: 1, borderColor: '#DCE8DF',
  },
  emptyIcon: { width: 54, height: 54, borderRadius: 27, backgroundColor: '#EDF6EE', alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#033921', textAlign: 'center' },
  emptyBody: { fontSize: 14, color: '#526B5D', textAlign: 'center', lineHeight: 20 },
  emptyActions: { width: '100%', gap: 8, marginTop: 4 },
  heroUpcoming: {
    backgroundColor: '#033921', borderRadius: 20, padding: 16, gap: 6,
  },
  heroTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  heroBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#D1FAE5', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  heroBadgeText: { fontSize: 12, fontWeight: '700', color: '#033921' },
  heroDate: { fontSize: 13, fontWeight: '600', color: '#CBE8D6' },
  heroName: { fontSize: 18, fontWeight: '800', color: '#FFFFFF', marginTop: 2 },
  heroTime: { fontSize: 14, fontWeight: '600', color: '#E2F5E9' },
  filterRow: { flexDirection: 'row', gap: 8, backgroundColor: '#E2ECE5', padding: 4, borderRadius: 14 },
  filterChip: { flex: 1, minHeight: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  filterChipSelected: { backgroundColor: '#FFFFFF', elevation: 1 },
  filterText: { fontSize: 14, fontWeight: '600', color: '#37584A', textAlign: 'center' },
  filterTextSelected: { color: '#033921', fontWeight: '700' },
  summaryCard: { backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, gap: 10, borderWidth: 1, borderColor: '#DCE8DF' },
  summaryMetrics: { flexDirection: 'row', alignItems: 'stretch' },
  summaryStat: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: 6 },
  summaryDivider: { width: 1, backgroundColor: '#DCE8DF' },
  summaryNumber: { fontSize: 19, fontWeight: '800', color: '#033921', textAlign: 'center' },
  summaryLabel: { fontSize: 13, fontWeight: '600', color: '#526B5D', textAlign: 'center' },
  scopeText: { fontSize: 12, color: '#526B5D', textAlign: 'center', borderTopWidth: 1, borderTopColor: '#EEF4F0', paddingTop: 8 },
  group: { gap: 10 },
  groupHeader: { fontSize: 16, fontWeight: '700', color: '#033921' },
  rateWrap: { gap: 8 },
  rateBox: { backgroundColor: '#F3F8F4', padding: 10, borderRadius: 12, gap: 4 },
  rateWindow: { fontSize: 14, fontWeight: '600', color: '#033921' },
  mutedNote: { fontSize: 13, color: '#526B5D', lineHeight: 19 },
  body: { ...theme.typography.body, color: theme.colors.text },
});
