import {
  classifyEarningsAvailability,
  classifyTargetAvailability,
  compactTime,
  localDate,
  targetView,
  type EarningsAvailabilityKind,
  type TargetAvailabilityKind,
} from '@/screens/EmpDashboard/dashboardState';
import { useTranslation } from 'react-i18next';
import { LanguageButton } from '@/components/profile/ServiceProgress';
import { TargetProgressRing } from '@/components/profile/TargetProgressRing';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import AppHeader from '@/components/AppHeader';
import MonthlySalary from './MonthlySalary';
import {
  isBusinessDate, minutesLabel, paiseLabel, PeriodReport,
  salaryError, SalaryError, salaryMaxPages, salaryMessages, SalaryPeriod, salaryPeriods,
  salaryProgress, salaryServices, SalaryReport, ServiceRow, shiftBusinessDate, validHistoryRange,
} from '@/api/salary.api';
import { hasSalaryExperience, useSalarySummary } from '@/context/SalarySession';
import { AuthContext } from '@/context/AuthContext';
import { UserRole } from '@/utils/enums/CommonEnum';
import { theme } from '@/theme/theme';

const targetState: Record<string, string> = {
  ASSIGNED_WORKING_DAY: 'Working day',
  KNOWN_ZERO_TARGET: 'Approved zero target',
  APPROVED_NON_WORKING: 'Rest day',
  APPROVED_HOLIDAY: 'Holiday',
  OUTSIDE_ENROLLMENT: 'Outside enrollment',
  MISSING_CALENDAR_COVERAGE: 'Calendar missing for this date',
  AMBIGUOUS_PARTIAL_DAY: 'Enrollment covers part of the day',
  INVALID_ASSIGNMENT: 'Calendar assignment needs review',
  UNSUPPORTED_TARGET_MODE: 'This target type is unavailable in the preview',
};
const postingLabels: Record<ServiceRow['postingState'], string> = {
  POSTED: 'Posted to earnings preview',
  AWAITING_POSTING: 'Awaiting posting',
  DELIVERY_REVIEW: 'Service delivery under review',
  FINANCIAL_REVIEW: 'Earnings under review',
};
const detailsCoverage: Record<string, string> = {
  PARTIAL: 'Partial records',
  UNAVAILABLE: 'Unavailable',
  OBSERVED: 'Recorded',
  OBSERVED_ROSTER: 'Recorded reservations',
};
const targetCoverage = {
  COMPLETE: 'Approved target',
  INCOMPLETE: 'Target information is incomplete',
  OUTSIDE_ENROLLMENT: 'Outside enrollment',
};

function Action({ label, onPress, selected, disabled }: {
  label: string; onPress: () => void; selected?: boolean; disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled}
      onPress={onPress} style={[styles.action, selected && styles.selected, disabled && styles.disabled]}>
      <Text style={[styles.actionText, selected && styles.selectedText]}>{label}</Text>
    </Pressable>
  );
}

function DateField({ label, value, onChange }: { label: string; value: string; onChange: (date: string) => void }) {
  return (
    <View style={styles.field}>
      <Text style={styles.muted}>{label} (IST)</Text>
      <TextInput style={styles.input} accessibilityLabel={label + ' in IST, format year-month-day'}
        placeholder="YYYY-MM-DD" autoCorrect={false} maxLength={10} value={value} onChangeText={onChange} />
    </View>
  );
}

function ReadError({ error, retry }: { error: SalaryError; retry: () => void }) {
  return (
    <View style={styles.card}>
      <Text accessibilityLiveRegion="polite" style={styles.body}>{salaryMessages[error]}</Text>
      {['temporary', 'range', 'unavailable'].includes(error) && <Action label="Retry" onPress={retry} />}
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const stateBannerContent: Record<
  Exclude<TargetAvailabilityKind, 'in_progress' | 'target_reached' | 'zero_target'>,
  { icon: keyof typeof Ionicons.glyphMap; bg: string; border: string; tint: string; titleKey: string; bodyKey: string }
> = {
  feature_disabled: {
    icon: 'toggle-outline',
    bg: '#F1F5F9',
    border: '#CBD5E1',
    tint: '#334155',
    titleKey: 'stateDisabledTitle',
    bodyKey: 'stateDisabledBody',
  },
  no_active_enrollment: {
    icon: 'person-remove-outline',
    bg: '#FFF8EB',
    border: '#F3D08A',
    tint: '#7A4300',
    titleKey: 'stateNoEnrollmentTitle',
    bodyKey: 'stateNoEnrollmentBody',
  },
  missing_policy_or_calendar: {
    icon: 'calendar-outline',
    bg: '#FFF7E6',
    border: '#F3C97A',
    tint: '#7A4300',
    titleKey: 'stateMissingCalendarTitle',
    bodyKey: 'stateMissingCalendarBody',
  },
  network_failure: {
    icon: 'cloud-offline-outline',
    bg: '#FEF2F2',
    border: '#FECACA',
    tint: '#991B1B',
    titleKey: 'stateNetworkTitle',
    bodyKey: 'stateNetworkBody',
  },
  no_completed_services: {
    icon: 'briefcase-outline',
    bg: '#EFF6FF',
    border: '#BFDBFE',
    tint: '#1E40AF',
    titleKey: 'stateNoServicesTitle',
    bodyKey: 'stateNoServicesBody',
  },
  pending_earnings_verification: {
    icon: 'time-outline',
    bg: '#FFF7ED',
    border: '#FED7AA',
    tint: '#9A3412',
    titleKey: 'statePendingVerificationTitle',
    bodyKey: 'statePendingVerificationBody',
  },
  unauthorized: {
    icon: 'lock-closed-outline',
    bg: '#FEF2F2',
    border: '#FECACA',
    tint: '#991B1B',
    titleKey: 'stateUnauthorizedTitle',
    bodyKey: 'stateUnauthorizedBody',
  },
  unsupported: {
    icon: 'information-circle-outline',
    bg: '#F8FAFC',
    border: '#CBD5E1',
    tint: '#334155',
    titleKey: 'stateUnsupportedTitle',
    bodyKey: 'stateUnsupportedBody',
  },
};

function TargetStateNotice({
  kind,
  onRetry,
}: {
  kind: TargetAvailabilityKind;
  onRetry?: () => void;
}) {
  const { t } = useTranslation('provider');
  if (kind === 'in_progress' || kind === 'target_reached' || kind === 'zero_target') return null;
  const spec = stateBannerContent[kind];
  return (
    <View style={[styles.noticeCard, { backgroundColor: spec.bg, borderColor: spec.border }]}>
      <View style={styles.noticeHeader}>
        <Ionicons name={spec.icon} size={22} color={spec.tint} />
        <Text style={[styles.noticeTitle, { color: spec.tint }]}>{t(spec.titleKey)}</Text>
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.noticeBody}>{t(spec.bodyKey)}</Text>
      {kind === 'network_failure' && onRetry && (
        <Action label={t('retry')} onPress={onRetry} />
      )}
    </View>
  );
}

function earningsStatusTag(kind: EarningsAvailabilityKind, t: (k: string) => string): string | null {
  switch (kind) {
    case 'pending_earnings_verification': return t('statePendingVerificationTitle');
    case 'no_completed_services': return t('stateNoServicesTitle');
    case 'no_active_enrollment': return t('stateNoEnrollmentTitle');
    case 'missing_policy_or_calendar': return t('stateMissingCalendarTitle');
    case 'feature_disabled': return t('stateDisabledTitle');
    case 'network_failure': return t('stateNetworkTitle');
    case 'unavailable': return t('unavailable');
    default: return null;
  }
}

function PeriodDetails({
  result,
  daily,
  date,
  range,
  availabilityKind,
  onOpenJobs,
  onOpenSalaryDetails,
}: {
  range: SalaryPeriod;
  result: PeriodReport;
  date: string;
  daily?: SalaryReport['daily'];
  availabilityKind: TargetAvailabilityKind;
  onOpenJobs: () => void;
  onOpenSalaryDetails: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { t, i18n } = useTranslation('provider');
  const { target, throughDate } = result;
  const { attendance, reservations, shadowEarnings } = throughDate;
  const { goal, completed, points, left, message } = targetView(result);
  const earningsKind = classifyEarningsAvailability(result);
  const earningsStatus = earningsStatusTag(earningsKind, t);
  const duration = (n?: number | null) => compactTime(n, i18n.language, t('unavailable'));

  const throughEndDate = date;
  const fullEndDate = shiftBusinessDate(target.toDateExclusive, -1);
  const throughRangeText = target.fromDate === throughEndDate
    ? localDate(date, i18n.language)
    : `${localDate(target.fromDate, i18n.language)} – ${localDate(throughEndDate, i18n.language)}`;
  const fullRangeText = `${localDate(target.fromDate, i18n.language)} – ${localDate(fullEndDate, i18n.language)}`;

  const statusText = availabilityKind === 'no_completed_services'
    ? t('stateNoServicesTitle')
    : availabilityKind === 'pending_earnings_verification'
      ? t('statePendingVerificationTitle')
      : availabilityKind === 'missing_policy_or_calendar'
        ? t('incomplete')
        : availabilityKind === 'no_active_enrollment'
          ? t('stateNoEnrollmentTitle')
          : t(message);

  const moneyValue = shadowEarnings.postedEarningsPaise != null
    ? paiseLabel(shadowEarnings.postedEarningsPaise).replace(/\.00$/, '')
    : (earningsKind === 'no_completed_services' ? t('notRecordedYet') : t('unavailable'));

  const jobsValue = throughDate.verifiedFulfillmentCount != null
    ? String(throughDate.verifiedFulfillmentCount)
    : (availabilityKind === 'no_completed_services' ? t('notRecordedYet') : t('unavailable'));

  return (
    <>
      <TargetStateNotice kind={availabilityKind} />

      <View style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <View style={styles.heroTitleCol}>
            <Text style={styles.heroTitle}>{t('target')}</Text>
            <Text style={styles.heroSubtitle}>
              {range === 'day' ? throughRangeText : `${t('through')} ${localDate(date, i18n.language)}`}
            </Text>
          </View>
          <View style={styles.periodBadge}>
            <Text style={styles.periodBadgeText}>
              {t(range === 'day' ? 'today' : range === 'week' ? 'week' : 'month')}
            </Text>
          </View>
        </View>

        <TargetProgressRing
          points={points}
          goal={goal}
          completed={completed}
          completedLabel={completed != null ? duration(completed) : t('notRecordedYet')}
          targetLabel={goal != null ? duration(goal) : t('unavailable')}
          statusLabel={statusText}
          overTargetLabel={t('overTarget')}
          unavailableLabel={t('unavailable')}
        />

        <View style={styles.statStrip}>
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>{t('completedHours')}</Text>
            <Text style={styles.statNumber}>{completed != null ? duration(completed) : t('notRecordedYet')}</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>{t('targetHours')}</Text>
            <Text style={styles.statNumber}>{goal != null ? duration(goal) : t('unavailable')}</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}>
            <Text style={styles.statLabel}>{t('remainingHours')}</Text>
            <Text style={styles.statNumber}>
              {goal === 0 ? duration(0) : left != null ? duration(left) : t('unavailable')}
            </Text>
          </View>
        </View>

        <View style={styles.targetComparison}>
          <View style={styles.targetCompareRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.compareLabel}>{t('throughTargetTitle')}</Text>
              <Text style={styles.compareSub}>{throughRangeText}</Text>
            </View>
            <Text style={styles.compareValue}>
              {target.throughDate.coverage === 'COMPLETE'
                ? duration(target.throughDate.totals?.targetMinutes)
                : target.throughDate.coverage === 'OUTSIDE_ENROLLMENT'
                  ? t('stateNoEnrollmentTitle')
                  : t('incomplete')}
            </Text>
          </View>
          <View style={styles.targetCompareDivider} />
          <View style={styles.targetCompareRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.compareLabel}>{t(range === 'week' ? 'weekGoal' : range === 'month' ? 'monthGoal' : 'fullPeriodTargetTitle')}</Text>
              <Text style={styles.compareSub}>{fullRangeText}</Text>
            </View>
            <Text style={styles.compareValue}>
              {target.fullPeriod.coverage === 'COMPLETE'
                ? duration(target.fullPeriod.totals?.targetMinutes)
                : target.fullPeriod.coverage === 'OUTSIDE_ENROLLMENT'
                  ? t('stateNoEnrollmentTitle')
                  : t('incomplete')}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.summaryGrid}>
        <Pressable accessibilityRole="button" onPress={onOpenSalaryDetails} style={styles.summaryTile}>
          <View style={styles.tileIconRow}>
            <View style={[styles.tileIcon, { backgroundColor: '#E6F5EC' }]}>
              <Ionicons name="wallet-outline" size={20} color="#075331" />
            </View>
            <Ionicons name="chevron-forward" size={18} color="#64748B" />
          </View>
          <Text style={styles.tileLabel}>{t('estimate')}</Text>
          <Text style={shadowEarnings.postedEarningsPaise != null ? styles.tileMoney : styles.tileFallback}>
            {moneyValue}
          </Text>
          <Text style={earningsKind === 'pending_earnings_verification' ? styles.tilePending : styles.tileHint}>
            {earningsStatus ?? t('estimateOnlyNote')}
          </Text>
        </Pressable>

        <Pressable accessibilityRole="button" onPress={onOpenJobs} style={styles.summaryTile}>
          <View style={styles.tileIconRow}>
            <View style={[styles.tileIcon, { backgroundColor: '#EFF6FF' }]}>
              <Ionicons name="checkmark-done-outline" size={20} color="#1D4ED8" />
            </View>
            <Ionicons name="chevron-forward" size={18} color="#64748B" />
          </View>
          <Text style={styles.tileLabel}>{t('jobs')}</Text>
          <Text style={throughDate.verifiedFulfillmentCount != null ? styles.tileMoney : styles.tileFallback}>
            {jobsValue}
          </Text>
          <Text style={styles.tileHint}>{t('history')}</Text>
        </Pressable>
      </View>

      <Pressable accessibilityRole="button" onPress={onOpenSalaryDetails} style={styles.salaryNavBanner}>
        <View style={styles.salaryNavLeft}>
          <Ionicons name="document-text-outline" size={22} color="#FFFFFF" />
          <View style={{ flex: 1 }}>
            <Text style={styles.salaryNavTitle}>{t('viewSalaryDetails')}</Text>
            <Text style={styles.salaryNavSub}>{t('notice')}</Text>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={20} color="#FFFFFF" />
      </Pressable>

      <View style={styles.card}>
        <Action label={t(expanded ? 'less' : 'more')} onPress={() => setExpanded(previous => !previous)} />
        {expanded && (
          <>
            <Text style={styles.muted}>{localDate(target.fromDate, i18n.language)} – {localDate(fullEndDate, i18n.language)}</Text>
            <Metric label="Verified completed services" value={String(throughDate.verifiedFulfillmentCount ?? 'Unavailable')} />
            <Text style={styles.muted}>{targetCoverage[target.throughDate.coverage]}</Text>
            <Metric label="Service time counted for earnings" value={minutesLabel(shadowEarnings.postedMinutes)} />
            <Metric label="Time waiting for review" value={minutesLabel(throughDate.awaitingPostingMinutes)} />
            <Metric label="Jobs under review" value={String(throughDate.deliveryReviewFulfillmentCount ?? 'Unavailable')} />
            <Metric label="Rest days" value={String(target.throughDate.totals?.restDays ?? 'Unavailable')} />
            <Metric label="Holidays" value={String(target.throughDate.totals?.holidays ?? 'Unavailable')} />
            <View style={styles.row}>
              <Metric label="Expected reserved time through date" value={minutesLabel(target.throughDate.totals?.expectedReservedMinutes)} />
              <Metric label="Expected reserved time for period" value={minutesLabel(target.fullPeriod.totals?.expectedReservedMinutes)} />
              <Metric label="Recorded reserved time" value={minutesLabel(reservations.observedReservedMinutes)} />
              <Metric label="Recorded reservations" value={String(reservations.observedReservationCount ?? 'Unavailable')} />
              <Metric label="Recorded attendance" value={minutesLabel(attendance.grossMinutes)} />
              <Metric label="Recorded breaks" value={minutesLabel(attendance.breakMinutes)} />
              <Metric label="Net attendance" value={minutesLabel(attendance.netMinutes)} />
            </View>
            <Text style={styles.muted}>Reservations · {detailsCoverage[reservations.coverage] ?? 'Unavailable'}</Text>
            <Text style={styles.muted}>Attendance · {attendance.provisional ? 'Provisional' : (detailsCoverage[attendance.coverage] ?? 'Unavailable')}</Text>
            <Text style={styles.body}>Attendance tracks time on shift. Verified service tracks completed work with accepted evidence.</Text>
            {daily?.length ? (
              <>
                <Text style={styles.heading}>Daily targets</Text>
                {daily.map(({ target: row, metrics: observed }) => (
                  <View key={row.date} style={styles.daily}>
                    <Text style={styles.value}>{localDate(row.date, i18n.language)} · {targetState[row.state] ?? 'Target status unavailable'}</Text>
                    <Text style={styles.muted}>Target {minutesLabel(row.targetMinutes)} · Verified {minutesLabel(observed.verifiedServiceMinutes)}</Text>
                  </View>
                ))}
              </>
            ) : (
              <>
                {target.fullPeriod.issues.map(issue => (
                  <Text key={issue.date} style={styles.muted}>{localDate(issue.date, i18n.language)} · {targetState[issue.state] ?? 'Target unavailable'}</Text>
                ))}
                {!!target.fullPeriod.outsideEnrollmentDates.length &&
                  <Text style={styles.muted}>Outside enrollment · {target.fullPeriod.outsideEnrollmentDates.map(day => localDate(day, i18n.language)).join(', ')}</Text>}
              </>
            )}
          </>
        )}
      </View>
    </>
  );
}

function ServiceHistory({ initialDate, revision, session }: { initialDate: string; revision: number; session: string }) {
  const [from, setFrom] = useState(() => shiftBusinessDate(initialDate, -6));
  const [to, setTo] = useState(initialDate);
  const [range, setRange] = useState({ from, end: shiftBusinessDate(to, 1) });
  const [hint, setHint] = useState('');
  const [rows, setRows] = useState<ServiceRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const seenCursors = useRef(new Set<string>());
  const [error, setError] = useState<SalaryError>();
  const [loading, setLoading] = useState(true);
  const request = useRef<AbortController | null>(null);
  const focused = useIsFocused();
  const pages = useRef(0);

  const load = useCallback((after?: string) => {
    if (request.current) return;
    const operation = new AbortController();
    request.current = operation;
    setLoading(true);
    setError(undefined);
    if (!after) {
      pages.current = 0;
      seenCursors.current.clear();
      setRows([]);
      setCursor(null);
    }
    void salaryServices(range.from, range.end, session, operation.signal, after).then(page => {
      if (operation.signal.aborted) return;
      pages.current++;
      setRows(previous => after ? [...previous, ...page.data] : page.data);
      const next = page.nextCursor && !seenCursors.current.has(page.nextCursor) ? page.nextCursor : null;
      if (next) seenCursors.current.add(next);
      setCursor(next);
    }).catch(error => {
      if (operation.signal.aborted) return;
      const failure = salaryError(error);
      if (failure === 'unauthorized' || failure === 'unsupported' || failure === 'disabled') {
        setRows([]);
        setCursor(null);
      }
      setError(failure);
    }).finally(() => {
      if (request.current === operation) {
        request.current = null;
        setLoading(false);
      }
    });
  }, [range, session]);

  useEffect(() => {
    if (!focused) return;
    load();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [focused, load, revision]);

  const apply = () => {
    const end = isBusinessDate(to) ? shiftBusinessDate(to, 1) : '';
    if (!validHistoryRange(from, end) || to > initialDate) {
      setHint('Enter 1 to 31 IST dates ending today or earlier.');
      return;
    }
    setHint('');
    request.current?.abort();
    request.current = null;
    setRows([]);
    setCursor(null);
    setLoading(true);
    setRange({ from, end });
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => load()} />}>
      <View style={styles.card}>
        <Text style={styles.heading}>Service earnings preview</Text>
        <View style={styles.row}>
          <DateField label="From date" value={from} onChange={setFrom} />
          <DateField label="Through date" value={to} onChange={setTo} />
        </View>
        {!!hint && <Text accessibilityLiveRegion="polite" style={styles.body}>{hint}</Text>}
        <Action label="Apply date range" onPress={apply} />
        <Text style={styles.muted}>Showing {range.from} to {shiftBusinessDate(range.end, -1)} IST</Text>
      </View>
      {error && <ReadError error={error} retry={() => load(cursor ?? undefined)} />}
      {!rows.length && !loading && !error &&
        <Text style={styles.body}>No service earnings records are available for these dates.</Text>}
      {rows.map((row, index) => (
        <View key={index} style={styles.card}>
          <Text style={styles.heading}>{row.bookingReference ?? 'Service'} · {row.serviceDate} IST</Text>
          <Text style={styles.value}>{postingLabels[row.postingState]}</Text>
          <View style={styles.row}>
            <Metric label="Verified service" value={minutesLabel(row.verifiedServiceMinutes)} />
            <Metric label="Posted preview earnings" value={paiseLabel(row.postedShadowEarningsPaise)} />
            {row.postingState === 'DELIVERY_REVIEW' && row.purchasedMinutesUnderReview != null &&
              <Metric label="Purchased time under review" value={minutesLabel(row.purchasedMinutesUnderReview)} />}
          </View>
        </View>
      ))}
      {!!cursor && !error && pages.current < salaryMaxPages &&
        <Action label="Load more services" disabled={loading} onPress={() => load(cursor)} />}
      {!!cursor && pages.current >= salaryMaxPages &&
        <Text style={styles.body}>Choose a shorter range to see more services.</Text>}
    </ScrollView>
  );
}

export default function SalaryScreen() {
  const { t, i18n } = useTranslation('provider');
  const [showDates, setShowDates] = useState(false);
  const labels = { day: t('today'), week: t('week'), month: t('month') };
  const historicalLabels = { day: t('dayLabel'), week: t('weekLabel'), month: t('monthLabel') };
  const navigation = useNavigation();
  const { userToken, userRole } = useContext(AuthContext);
  const { report, error, loading, refresh, revision } = useSalarySummary();
  const [section, setSection] = useState<'targets' | 'services' | 'earnings'>('targets');
  const [period, setPeriod] = useState<SalaryPeriod>('day');
  const [draft, setDraft] = useState('');
  const [historical, setHistorical] = useState<string>();
  const [hint, setHint] = useState('');
  const [reload, setReload] = useState(0);
  const [historicalRead, setHistoricalRead] = useState<{ key: string; report?: SalaryReport; error?: SalaryError }>();
  const focused = useIsFocused();
  const available = hasSalaryExperience(report);
  const historyKey = historical && JSON.stringify([historical, period, reload, revision]);
  const selectedHistory = historicalRead?.key === historyKey ? historicalRead : undefined;

  useEffect(() => {
    if (!focused || !available || section !== 'targets' || !historical || !historyKey || !userToken) return;
    const controller = new AbortController();
    void salaryProgress(period, historical, userToken, controller.signal).then(response => {
      if (!controller.signal.aborted) setHistoricalRead({ key: historyKey, report: response });
    }).catch(error => {
      if (!controller.signal.aborted) setHistoricalRead({ key: historyKey, error: salaryError(error) });
    });
    return () => controller.abort();
  }, [focused, available, section, period, historical, historyKey, userToken]);

  const showDate = (chosen = draft) => {
    if (!report || !isBusinessDate(chosen) || chosen > report.date) {
      setHint('Enter a valid IST date on or before ' + (report?.date ?? 'today') + '.');
      return;
    }
    setHint('');
    setDraft(chosen);
    setHistorical(chosen);
    setShowDates(false);
  };

  const selected = historical ? selectedHistory?.report : report;
  const result = selected?.periods[period];
  const [monthlyReload, setMonthlyReload] = useState(0);
  const milestonesOnly = available && section === 'targets' && period === 'month' && !historical;
  const showMonthly = (section === 'earnings' && !error) || milestonesOnly;
  const refreshing = loading || (section === 'targets' && available && !!historical && !selectedHistory);

  const activeError = selectedHistory?.error ?? error;
  const targetKind = classifyTargetAvailability({
    error: activeError,
    report: selected ?? report,
    period: result,
  });

  const quickDates = report
    ? [
        { label: t('today'), date: report.date },
        { label: localDate(shiftBusinessDate(report.date, -1), i18n.language), date: shiftBusinessDate(report.date, -1) },
        { label: localDate(shiftBusinessDate(report.date, -7), i18n.language), date: shiftBusinessDate(report.date, -7) },
      ]
    : [];

  const navState = (navigation as { getState?: () => { type?: string } }).getState?.();
  const isStack = navState?.type === 'stack';
  const showBack = section !== 'targets' || (isStack && ((navigation as { canGoBack?: () => boolean }).canGoBack?.() ?? true));

  useEffect(() => {
    if (!focused || section === 'targets') return;
    const sub = BackHandler?.addEventListener?.('hardwareBackPress', () => {
      setSection('targets');
      return true;
    });
    return () => sub?.remove?.();
  }, [focused, section]);

  return (
    <View style={styles.screen}>
      <AppHeader
        title={t(section === 'earnings' ? 'earnings' : section === 'services' ? 'history' : 'targets')}
        subtitle={section === 'targets' ? t('targetsSubtitle') : undefined}
        backgroundColor="#F4F7F4"
        showBack={showBack}
        onBackPress={() => {
          if (section !== 'targets') setSection('targets');
          else navigation.goBack();
        }}
      />
      {available && (
        <View style={styles.toolbar}>
          <View style={styles.navTabs} accessibilityRole="tablist">
            <Pressable accessibilityRole="tab" accessibilityState={{ selected: section === 'targets' }}
              onPress={() => setSection('targets')}
              style={[styles.navTab, section === 'targets' && styles.navTabSelected]}>
              <Text style={[styles.navTabText, section === 'targets' && styles.navTabTextSelected]}>{t('targets')}</Text>
            </Pressable>
            <Pressable accessibilityRole="tab" accessibilityState={{ selected: section === 'earnings' }}
              onPress={() => setSection('earnings')}
              style={[styles.navTab, section === 'earnings' && styles.navTabSelected]}>
              <Text style={[styles.navTabText, section === 'earnings' && styles.navTabTextSelected]}>{t('earnings')}</Text>
            </Pressable>
            <Pressable accessibilityRole="tab" accessibilityState={{ selected: section === 'services' }}
              onPress={() => setSection('services')}
              style={[styles.navTab, section === 'services' && styles.navTabSelected]}>
              <Text style={[styles.navTabText, section === 'services' && styles.navTabTextSelected]}>{t('history')}</Text>
            </Pressable>
          </View>
        </View>
      )}
      {section === 'services' && report && available && userToken ? (
        <ServiceHistory initialDate={report.date} revision={revision} session={userToken} />
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => {
            refresh(true);
            setMonthlyReload(value => value + 1);
            if (historical) setReload(value => value + 1);
          }} />}>
          {section === 'targets' && (
            <View style={styles.periods} accessibilityRole="tablist">
              {salaryPeriods.map(key => (
                <Pressable
                  key={key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: period === key }}
                  onPress={() => setPeriod(key)}
                  style={[styles.periodPill, period === key && styles.periodPillSelected]}
                >
                  <Text style={[styles.periodPillText, period === key && styles.periodPillTextSelected]}>
                    {(historical ? historicalLabels : labels)[key]}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          {!report && loading && (
            <View style={styles.loadingCard}>
              <ActivityIndicator accessibilityLabel="Loading earnings preview" color={theme.colors.primary} />
              <Text style={styles.muted}>{t('loading')}</Text>
            </View>
          )}

          {section === 'targets' && !loading && (activeError || (report && !available)) && (
            <TargetStateNotice
              kind={targetKind}
              onRetry={() => {
                if (historical) setReload(value => value + 1);
                else refresh(true);
              }}
            />
          )}

          {section === 'targets' && report && available && (
            <>
              {historical && (
                <View style={styles.historicalBar}>
                  <Text style={styles.body}>{localDate(historical, i18n.language)}</Text>
                  <Action label={t('currentPeriodsAction')} onPress={() => {
                    setHistorical(undefined);
                    setDraft('');
                    setHint('');
                  }} />
                </View>
              )}
              {result && selected ? (
                <PeriodDetails
                  range={period}
                  key={period + selected.date}
                  result={result}
                  date={selected.date}
                  daily={selected.daily}
                  availabilityKind={targetKind}
                  onOpenJobs={() => setSection('services')}
                  onOpenSalaryDetails={() => setSection('earnings')}
                />
              ) : !activeError && selected ? (
                <TargetStateNotice kind="no_active_enrollment" />
              ) : null}
            </>
          )}

          {section === 'earnings' && (
            <>
              {error ? (
                <TargetStateNotice kind={targetKind} onRetry={() => refresh(true)} />
              ) : (
                <View style={styles.noticeInfo}>
                  <Ionicons name="information-circle-outline" size={18} color="#37584A" />
                  <Text style={styles.muted}>{t('notice')}</Text>
                </View>
              )}
            </>
          )}

          {showMonthly && userRole === UserRole.SINGLE_EMPLOYEE && userToken && (
            <View key={milestonesOnly ? 'milestones' : 'salary'}>
              <MonthlySalary key={userToken} revision={revision + ":" + monthlyReload}
                language={i18n.language}
                translate={key => t(key)}
                milestonesOnly={milestonesOnly}
                today={report?.date ?? new Date(Date.now() + 19800000).toISOString().slice(0, 10)}
                session={userToken}
              />
            </View>
          )}

          {section === 'targets' && (
            <>
              <View style={styles.row}>
                {available && <Action label={t(showDates ? 'less' : 'pastDatesAction')} onPress={() => setShowDates(value => !value)} />}
                <LanguageButton />
              </View>
              {available && showDates && (
                <View style={styles.card}>
                  <Text style={styles.heading}>{t('chooseDateTitle')}</Text>
                  <View style={styles.row}>
                    {quickDates.map(item => (
                      <Pressable key={item.date} accessibilityRole="button" onPress={() => showDate(item.date)} style={styles.quickDateChip}>
                        <Text style={styles.quickDateText}>{item.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <DateField label="Choose a report date" value={draft} onChange={setDraft} />
                  {!!hint && <Text accessibilityLiveRegion="polite" style={styles.body}>{hint}</Text>}
                  <View style={styles.row}>
                    <Action label={t('showDateAction')} onPress={() => showDate()} />
                  </View>
                </View>
              )}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F4F7F4' },
  toolbar: { paddingHorizontal: 16, paddingBottom: 8 },
  navTabs: { flexDirection: 'row', gap: 6, backgroundColor: '#E4EDE7', padding: 4, borderRadius: 14 },
  navTab: { flex: 1, minHeight: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  navTabSelected: { backgroundColor: '#FFFFFF', elevation: 1 },
  navTabText: { fontSize: 13, fontWeight: '600', color: '#37584A', textAlign: 'center' },
  navTabTextSelected: { color: '#033921', fontWeight: '700' },
  periods: { flexDirection: 'row', gap: 6, padding: 5, borderRadius: 16, backgroundColor: '#E2ECE5' },
  periodPill: { flex: 1, minHeight: 46, borderRadius: 12, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 8 },
  periodPillSelected: { backgroundColor: '#033921' },
  periodPillText: { fontSize: 14, fontWeight: '600', color: '#033921', textAlign: 'center' },
  periodPillTextSelected: { color: '#FFFFFF', fontWeight: '700' },
  content: { padding: 16, paddingTop: 8, paddingBottom: 32, gap: 14 },
  loadingCard: { padding: 24, borderRadius: 18, backgroundColor: '#FFFFFF', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#E0E9E2' },
  heroCard: { padding: 18, borderRadius: 22, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#DCE8DF', gap: 14 },
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  heroTitleCol: { flex: 1, gap: 2 },
  heroTitle: { color: '#033921', fontSize: 19, fontWeight: '700' },
  heroSubtitle: { color: '#4A6557', fontSize: 13, fontWeight: '500' },
  periodBadge: { backgroundColor: '#EDF6EE', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  periodBadgeText: { color: '#075331', fontSize: 12, fontWeight: '700' },
  statStrip: { flexDirection: 'row', alignItems: 'stretch', backgroundColor: '#F4F8F5', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 8 },
  statItem: { flex: 1, alignItems: 'center', gap: 4, paddingHorizontal: 4 },
  statDivider: { width: 1, backgroundColor: '#D6E4DA' },
  statLabel: { fontSize: 12, color: '#526B5D', fontWeight: '600', textAlign: 'center' },
  statNumber: { fontSize: 16, color: '#033921', fontWeight: '800', textAlign: 'center' },
  targetComparison: { backgroundColor: '#F9FBF9', borderRadius: 14, borderWidth: 1, borderColor: '#E3ECE6', padding: 12, gap: 10 },
  targetCompareRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  targetCompareDivider: { height: 1, backgroundColor: '#E3ECE6' },
  compareLabel: { fontSize: 14, fontWeight: '700', color: '#033921' },
  compareSub: { fontSize: 12, color: '#526B5D' },
  compareValue: { fontSize: 15, fontWeight: '700', color: '#075331' },
  summaryGrid: { flexDirection: 'row', gap: 12 },
  summaryTile: { flex: 1, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, borderWidth: 1, borderColor: '#DCE8DF', gap: 6, minHeight: 120 },
  tileIconRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tileIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { fontSize: 13, fontWeight: '600', color: '#4A6557', marginTop: 4 },
  tileMoney: { fontSize: 22, fontWeight: '800', color: '#033921', fontVariant: ['tabular-nums'] },
  tileFallback: { fontSize: 16, fontWeight: '700', color: '#334155' },
  tileHint: { fontSize: 12, color: '#526B5D' },
  tilePending: { fontSize: 12, fontWeight: '700', color: '#9A3412' },
  salaryNavBanner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#033921', borderRadius: 18, padding: 16, gap: 12 },
  salaryNavLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  salaryNavTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  salaryNavSub: { color: '#CBE8D6', fontSize: 12, marginTop: 2 },
  noticeCard: { padding: 16, borderRadius: 18, borderWidth: 1, gap: 8 },
  noticeHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  noticeTitle: { flex: 1, fontSize: 16, fontWeight: '700' },
  noticeBody: { fontSize: 14, lineHeight: 20, color: '#334155' },
  noticeInfo: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#EDF6EE', padding: 12, borderRadius: 12 },
  historicalBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, backgroundColor: '#FFFFFF', padding: 12, borderRadius: 14, borderWidth: 1, borderColor: '#DCE8DF' },
  quickDateChip: { minHeight: 40, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: '#EDF6EE', justifyContent: 'center' },
  quickDateText: { color: '#033921', fontSize: 13, fontWeight: '600' },
  card: { padding: 14, gap: 8, borderRadius: 16, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: '#DCE8DF' },
  heading: { color: theme.colors.text, fontSize: 17, fontWeight: '700' },
  body: { color: theme.colors.text, fontSize: 15 },
  muted: { color: '#526B5D', fontSize: 13 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexGrow: 1, flexBasis: '42%', paddingVertical: 5 },
  value: { color: theme.colors.primary, fontSize: 15, fontWeight: '700' },
  action: { flexGrow: 1, maxWidth: '100%', minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: '#C5DDD0', backgroundColor: '#FFFFFF' },
  selected: { backgroundColor: '#033921', borderColor: '#033921' },
  disabled: { opacity: 0.55 },
  actionText: { fontSize: 14, color: '#033921', fontWeight: '600', textAlign: 'center' },
  selectedText: { color: '#FFFFFF' },
  field: { flexGrow: 1, flexBasis: '42%' },
  input: { minHeight: 48, paddingHorizontal: 10, borderWidth: 1, borderColor: theme.colors.mediumLine, borderRadius: 8, color: theme.colors.text },
  daily: { paddingVertical: 6, borderTopWidth: 1, borderTopColor: theme.colors.border },
});
