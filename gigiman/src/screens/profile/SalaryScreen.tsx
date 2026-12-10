import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import AppHeader from '@/components/AppHeader';
import MonthlySalary from './MonthlySalary';
import {
  achievementLabel, isBusinessDate, minutesLabel, paiseLabel, PeriodReport, progressWidth,
  salaryError, SalaryError, salaryMaxPages, salaryMessages, SalaryPeriod, salaryPeriods,
  salaryProgress, salaryServices, SalaryReport, ServiceRow, shiftBusinessDate, validHistoryRange,
} from '@/api/salary.api';
import { hasSalaryExperience, useSalarySummary } from '@/context/SalarySession';
import { AuthContext } from '@/context/AuthContext';
import { UserRole } from '@/utils/enums/CommonEnum';
import { theme } from '@/theme/theme';

const labels = { day: 'Today', week: 'This Week', month: 'This Month' };
const historicalLabels = { day: 'Day', week: 'Week', month: 'Month' };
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

function PeriodDetails({ result, daily, date }: { result: PeriodReport; date: string; daily?: SalaryReport['daily'] }) {
  const [expanded, setExpanded] = useState(false);
  const { target, throughDate, achievementThroughDate } = result;
  const { attendance, reservations, shadowEarnings } = throughDate;
  const points = achievementThroughDate.achievementBasisPoints;
  return (
    <>
      <View style={styles.card}>
        <Text style={styles.heading}>Service progress</Text>
        <Text style={styles.muted}>{target.fromDate} to {shiftBusinessDate(target.toDateExclusive, -1)} IST</Text>
        <Text style={styles.body}>Counts through {date} IST</Text>
        <View style={styles.row}>
          <Metric label="Verified service" value={minutesLabel(throughDate.verifiedServiceMinutes)} />
          <Metric label="Verified completed services" value={String(throughDate.verifiedFulfillmentCount ?? 'Unavailable')} />
          <Metric label="Target through date" value={minutesLabel(target.throughDate.totals?.targetMinutes)} />
          <Metric label="Full-period target" value={minutesLabel(target.fullPeriod.totals?.targetMinutes)} />
          <Metric label="Remaining through date" value={minutesLabel(achievementThroughDate.remainingMinutes)} />
        </View>
        <Text style={styles.value}>Achievement · {achievementLabel(points)}</Text>
        {points !== null && (
          <View style={styles.track} accessible accessibilityLabel={'Target achievement ' + achievementLabel(points)}>
            <View style={[styles.fill, { width: `${progressWidth(points)}%` }]} />
          </View>
        )}
        <Text style={styles.muted}>{targetCoverage[target.throughDate.coverage]}</Text>
        {!!target.throughDate.totals?.restDays &&
          <Text style={styles.muted}>Approved rest days through date · {target.throughDate.totals.restDays}</Text>}
        {!!target.throughDate.totals?.holidays &&
          <Text style={styles.muted}>Approved holidays through date · {target.throughDate.totals.holidays}</Text>}
        {target.fullPeriod.coverage !== target.throughDate.coverage &&
          <Text style={styles.muted}>Full period · {targetCoverage[target.fullPeriod.coverage]}</Text>}
        {throughDate.deliveryCoverage === 'PARTIAL' &&
          <Text style={styles.muted}>This view covers services with accepted completion evidence.</Text>}
      </View>
      <View style={styles.card}>
        <Text style={styles.heading}>Preview earnings</Text>
        <View style={styles.row}>
          <Metric label="Posted preview amount" value={paiseLabel(shadowEarnings.postedEarningsPaise)} />
          <Metric label="Posted service time" value={minutesLabel(shadowEarnings.postedMinutes)} />
          <Metric label="Verified time awaiting posting" value={minutesLabel(throughDate.awaitingPostingMinutes)} />
        </View>
        <Text style={styles.body}>Verified service counts toward your target while earnings posting is pending.</Text>
        {shadowEarnings.reasonCodes.length > 0 && <Text style={styles.muted}>Some earnings are under review.</Text>}
        {!!throughDate.deliveryReviewFulfillmentCount &&
          <Text style={styles.muted}>Services under delivery review · {throughDate.deliveryReviewFulfillmentCount}</Text>}
      </View>
      <View style={styles.card}>
        <Action label={expanded ? 'Hide target and attendance details' : 'Show target and attendance details'}
          onPress={() => setExpanded(previous => !previous)} />
        {expanded && (
          <>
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
                    <Text style={styles.value}>{row.date} · {targetState[row.state] ?? 'Target status unavailable'}</Text>
                    <Text style={styles.muted}>Target {minutesLabel(row.targetMinutes)} · Verified {minutesLabel(observed.verifiedServiceMinutes)}</Text>
                  </View>
                ))}
              </>
            ) : (
              <>
                {target.fullPeriod.issues.map(issue => (
                  <Text key={issue.date} style={styles.muted}>{issue.date} · {targetState[issue.state] ?? 'Target unavailable'}</Text>
                ))}
                {!!target.fullPeriod.outsideEnrollmentDates.length &&
                  <Text style={styles.muted}>Outside enrollment · {target.fullPeriod.outsideEnrollmentDates.join(', ')}</Text>}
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
  const navigation = useNavigation();
  const { userToken, userRole } = useContext(AuthContext);
  const { report, error, loading, refresh, revision } = useSalarySummary();
  const [section, setSection] = useState<'targets' | 'services'>('targets');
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

  const showDate = () => {
    if (!report || !isBusinessDate(draft) || draft > report.date) {
      setHint('Enter a valid IST date on or before ' + (report?.date ?? 'today') + '.');
      return;
    }
    setHint('');
    setHistorical(draft);
  };
  const selected = historical ? selectedHistory?.report : report;
  const result = selected?.periods[period];
  const [monthlyReload, setMonthlyReload] = useState(0);
  const refreshing = loading || (available && !!historical && !selectedHistory);
  return (
    <View style={styles.screen}>
      <AppHeader title="Earnings preview" showBack onBackPress={() => navigation.goBack()} />
      <View style={styles.toolbar}>
        <Text style={styles.body}>Shadow earnings preview. Amounts are for review and are not payable salary.</Text>
        {!!report && available && (
          <View style={styles.row}>
            <Action label="Targets" selected={section === 'targets'} onPress={() => setSection('targets')} />
            <Action label="Service history" selected={section === 'services'} onPress={() => setSection('services')} />
          </View>
        )}
      </View>
      {section === 'services' && report && available && userToken ? (
        <ServiceHistory initialDate={report.date} revision={revision} session={userToken} />
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => {
            refresh(true);
            setMonthlyReload(value => value + 1);
            if (historical) setReload(value => value + 1);
          }} />}>
          {userRole === UserRole.SINGLE_EMPLOYEE && userToken && <MonthlySalary key={userToken} today={new Date(Date.now() + 19800000).toISOString().slice(0, 10)}
            session={userToken} revision={revision + ":" + monthlyReload} />}
          {!report && loading && <ActivityIndicator accessibilityLabel="Loading earnings preview" color={theme.colors.primary} />}
          {error && <ReadError error={error} retry={() => refresh(true)} />}
          {report && !available && <Text style={styles.body}>No earnings preview is available for this account.</Text>}
          {report && available && (
            <>
              {report.periods.day?.target.throughDate.coverage === 'OUTSIDE_ENROLLMENT' &&
                <Text style={styles.body}>There is no current target enrollment. Choose a report date or open Service history to view available records.</Text>}
              <View style={styles.card}>
                <View style={styles.row}>
                  {salaryPeriods.map(key => (
                    <Action key={key} label={(historical ? historicalLabels : labels)[key]} selected={period === key} onPress={() => setPeriod(key)} />
                  ))}
                </View>
                <DateField label="Choose a report date" value={draft} onChange={setDraft} />
                {!!hint && <Text accessibilityLiveRegion="polite" style={styles.body}>{hint}</Text>}
                <View style={styles.row}>
                  <Action label="Show date" onPress={showDate} />
                  {historical && <Action label="Current periods" onPress={() => {
                    setHistorical(undefined);
                    setDraft('');
                    setHint('');
                  }} />}
                </View>
              </View>
              {selectedHistory?.error && <ReadError error={selectedHistory.error} retry={() => setReload(value => value + 1)} />}
              {result && selected && <PeriodDetails result={result} date={selected.date} daily={selected.daily} />}
              {selected && !result && <Text style={styles.body}>Target and earnings information is unavailable for these dates.</Text>}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  toolbar: { paddingHorizontal: 16, paddingBottom: 6 },
  content: { padding: 16, paddingTop: 8, paddingBottom: 32, gap: 12 },
  card: { padding: 14, gap: 8, borderRadius: 14, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.border },
  heading: { color: theme.colors.text, fontSize: 17, fontWeight: '700' },
  body: { color: theme.colors.text, fontSize: 14, lineHeight: 21 },
  muted: { color: theme.colors.textMuted, fontSize: 13, lineHeight: 19 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexGrow: 1, flexBasis: '42%', paddingVertical: 5 },
  value: { color: theme.colors.primary, fontSize: 15, fontWeight: '700' },
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border },
  selected: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  disabled: { opacity: 0.55 },
  actionText: { color: theme.colors.primary, fontWeight: '700', textAlign: 'center' },
  selectedText: { color: theme.colors.surface },
  field: { flexGrow: 1, flexBasis: '42%' },
  input: { minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: theme.colors.mediumLine, borderRadius: 8, color: theme.colors.text },
  track: { height: 8, borderRadius: 8, backgroundColor: theme.colors.border, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: theme.colors.primary },
  daily: { paddingVertical: 6, borderTopWidth: 1, borderTopColor: theme.colors.border },
});
