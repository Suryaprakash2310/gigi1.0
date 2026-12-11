import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { socket } from '@/socket/socket';
import {
  salaryMonthDate, minutesLabel, paiseLabel, salaryError, salaryMessages,
  salaryGuaranteeSummary, salaryMonthlyEstimate, salaryStatements, salaryStatementByMonth,
  type ProviderPayrollStatement, type SalaryError,
} from '@/api/salary.api';
import { theme } from '@/theme/theme';

const friendly: Record<string, string> = {
  UNAVAILABLE: 'No estimate is available for this month',
  UNCONFIGURED: 'Guarantee policy is not configured',
  DISABLED_BY_POLICY: 'Guarantee is disabled by policy',
  NOT_CONFIGURED: 'Incentives have not been configured',
  PENDING_EVIDENCE: 'Waiting for eligibility or financial evidence',
  PENDING_REVIEW: 'Waiting for review',
  PROVISIONAL: 'Provisional estimate',
  COMPLETE_SHADOW_ESTIMATE: 'Complete shadow estimate',
  ACHIEVED_PROVISIONALLY: 'Reached in the current estimate',
  SHADOW_ESTIMATE: 'Eligibility based on observed evidence',
  ELIGIBLE: 'Eligible', INELIGIBLE: 'Ineligible', PENDING: 'Pending',
  OUTSIDE: 'Outside enrollment', EXCLUDED: 'Rest day or excluded date',
  PAID_LEAVE: 'Paid leave', UNPAID_LEAVE: 'Unpaid leave',
  DAILY: 'Daily incentive', WEEKLY: 'Weekly incentive', FESTIVAL: 'Festival incentive',
  SPECIAL_DEMAND: 'Special-demand incentive',
};
const label = (value: string) => friendly[value] ?? value.toLowerCase().replace(/_/g, ' ');

const publicReasons: Record<string, string> = {
  NO_ACTIVE_ENROLLMENT: 'There is no salary enrollment for this month.',
  NO_PILOT_COVERAGE: 'Monthly estimates are unavailable for this account.',
  MIXED_OR_MISSING_MONTH_TERMS: 'The approved salary terms for this month need review.',
  PINNED_TERMS_UNAVAILABLE: 'Approved salary terms for this month are unavailable.',
  SERVICE_FINANCIAL_EVIDENCE_INCOMPLETE: 'Some service earnings are still awaiting posting or review.',
  ELIGIBILITY_PENDING: 'Some working dates are awaiting eligibility confirmation.',
};

function useMonthlyRead<T>(read: (date: string, session: string, signal: AbortSignal) => Promise<T>,
  date: string, session: string, revision: string, enabled: boolean) {
  const focused = useIsFocused();
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<{ key: string; data?: T; error?: SalaryError }>();
  const lastRead = useRef(0);
  const key = JSON.stringify([session, date, revision, attempt]);
  useEffect(() => {
    if (!enabled || !focused) return;
    const reconnect = () => {
      if (Date.now() - lastRead.current < 30_000) return;
      lastRead.current = Date.now();
      setAttempt(value => value + 1);
    };
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') reconnect();
    });
    socket.on('connect', reconnect);
    return () => { foreground.remove(); socket.off('connect', reconnect); };
  }, [enabled, focused]);
  useEffect(() => {
    if (!enabled || !focused) return;
    const controller = new AbortController();
    setReading(true);
    lastRead.current = Date.now();
    void read(date, session, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key, error: salaryError(error) });
    }).finally(() => {
      if (!controller.signal.aborted) setReading(false);
    });
    return () => controller.abort();
  }, [read, date, session, key, enabled, focused]);
  const selected = !reading && result?.key === key ? result : undefined;
  return { ...selected, loading: enabled && !selected, retry: () => setAttempt(value => value + 1) };
}

function Metric({ name, value }: { name: string; value: string | number | null | undefined }) {
  return <View style={styles.metric}><Text style={styles.body}>{name}</Text>
    <Text style={styles.value}>{value ?? 'Unavailable'}</Text></View>;
}
function ReadState({ loading, error, retry }: { loading: boolean; error?: SalaryError; retry: () => void }) {
  if (loading) return <ActivityIndicator accessibilityLabel="Loading monthly salary estimate" color={theme.colors.primary} />;
  if (!error) return null;
  return <View>
    <Text style={styles.body}>{error === 'disabled' ? 'Monthly salary estimates are turned off.' : salaryMessages[error]}</Text>
    {(error === 'temporary' || error === 'unavailable' || error === 'range') &&
      <Pressable accessibilityRole="button" onPress={retry}><Text style={styles.action}>Retry</Text></Pressable>}
  </View>;
}

export default function MonthlySalary({ today, session, revision }: { today: string; session: string; revision: string }) {
  const [month, setMonth] = useState('');
  const [selected, setSelected] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const date = selected ?? today;
  const showMonth = () => {
    const chosen = salaryMonthDate(month, today);
    if (!chosen) { setInvalid(true); return; }
    setInvalid(false);
    setSelected(chosen === today ? undefined : chosen);
  };
  const [expanded, setExpanded] = useState(false);
  const [showStatements, setShowStatements] = useState(false);
  const estimate = useMonthlyRead(salaryMonthlyEstimate, date, session, revision, true);
  const eligibility = useMonthlyRead(salaryGuaranteeSummary, date, session, revision, expanded);
  const statementList = useMonthlyRead<ProviderPayrollStatement[]>(
    (_d, s, sig) => salaryStatements(s, sig),
    date, session, revision, showStatements,
  );
  const activeMonthKey = date.slice(0, 7);
  const monthStatement = useMonthlyRead<ProviderPayrollStatement>(
    (d, s, sig) => salaryStatementByMonth(d.slice(0, 7), s, sig),
    date, session, revision, showStatements,
  );
  const data = estimate.data;
  const row = data?.throughDate;
  const guarantee = row?.guarantee;
  const rules = row?.incentives.rules.filter(rule => rule.includedInMonth) ?? [];
  return <View style={styles.card}>
    <Text style={styles.title}>Estimated monthly salary</Text>
    <Text style={styles.total}>{paiseLabel(row?.estimatedMonthlySalaryPaise)}</Text>
    <Text style={styles.body}>{date.slice(0, 7)} · Through {date} IST · Shadow estimate</Text>
    <View style={styles.row}>
      <TextInput accessibilityLabel="Historical month in YYYY-MM format" placeholder="YYYY-MM" value={month}
        onChangeText={setMonth} maxLength={7} style={styles.input} />
      <Pressable accessibilityRole="button" onPress={showMonth}><Text style={styles.action}>Show month</Text></Pressable>
      {selected && <Pressable accessibilityRole="button" onPress={() => { setSelected(undefined); setInvalid(false); }}>
        <Text style={styles.action}>Current month</Text>
      </Pressable>}
    </View>
    {invalid && <Text style={styles.body}>Enter the current or an earlier IST month in YYYY-MM format.</Text>}
    <ReadState {...estimate} />
    {data && <Text style={styles.body}>{label(row?.financialReadiness ?? data.status)}</Text>}
    {data?.reasonCodes.filter(code => Object.prototype.hasOwnProperty.call(publicReasons, code)).map(code =>
      <Text style={styles.body} key={code}>{publicReasons[code]}</Text>)}
    {row && <>
      <View style={styles.row}>
        <Metric name="Posted service earnings" value={paiseLabel(row.postedServiceEarningsPaise)} />
        <Metric name="Eligible minimum guarantee" value={paiseLabel(guarantee?.proratedGuaranteePaise)} />
        <Metric name="Guarantee top-up" value={paiseLabel(row.guaranteeTopUpPaise)} />
        <Metric name="Estimated incentives" value={paiseLabel(row.incentivePaise)} />
        <Metric name="Service awaiting posting" value={minutesLabel(row.pendingPostingMinutes)} />
        <Metric name="Verified service" value={minutesLabel(row.verifiedServiceMinutes)} />
      </View>
      <Text style={styles.body}>When eligible, the guarantee top-up covers the gap between posted service earnings and your eligible minimum.</Text>
      <Text style={styles.body}>Guarantee · {label(row.guaranteeStatus)}</Text>
      <Text style={styles.title}>Incentives</Text>
      <Text style={styles.body}>{label(row.incentives.status)}. The highest achieved monthly slab applies once per applicable monthly rule.</Text>
      {rules.filter(rule => rule.kind === 'MONTHLY_SLAB').map((rule, index) => <View key={index} style={styles.row}>
        <Metric name="Achieved milestone" value={minutesLabel(rule.achievedMilestoneMinutes)} />
        <Metric name="Monthly rule estimate" value={paiseLabel(rule.estimatedRulePaise)} />
        <Metric name="Next milestone" value={rule.nextMilestoneMinutes === null && rule.achievedMilestoneMinutes != null
          ? 'Highest milestone reached' : minutesLabel(rule.nextMilestoneMinutes)} />
        <Metric name="Verified service remaining" value={minutesLabel(rule.remainingMinutes)} />
      </View>)}
      {expanded && rules.filter(rule => rule.kind !== 'MONTHLY_SLAB').map((rule, index) =>
        <Text key={index} style={styles.body}>{label(rule.kind)}{rule.creditDate ? ' · ' + rule.creditDate : ''} · {label(rule.status)} · {paiseLabel(rule.estimatedRulePaise)} before stacking</Text>)}
    </>}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}>
      <Text style={styles.action}>{expanded ? 'Hide eligibility and incentive details' : 'Show eligibility and incentive details'}</Text>
    </Pressable>
    {expanded && <>
      <ReadState {...eligibility} />
      {eligibility.data && <Text style={styles.body}>{label(eligibility.data.status)}</Text>}
      {(eligibility.data?.throughDate ?? guarantee) && <View style={styles.row}>
        <Metric name="Expected working dates" value={(eligibility.data?.throughDate ?? guarantee)?.approvedWorkingDays} />
        <Metric name="Eligible working dates" value={(eligibility.data?.throughDate ?? guarantee)?.eligibleUnits} />
        <Metric name="Pending working dates" value={(eligibility.data?.throughDate ?? guarantee)?.pendingUnits} />
      </View>}
      {eligibility.data?.days.map(day => <Text key={day.date} style={styles.body}>
        {day.date} · {label(day.unit)}{' · ' + label(day.classification)}{day.recordedEvent ? ' · ' + label(day.recordedEvent) : ''}
      </Text>)}
    </>}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: showStatements }} onPress={() => setShowStatements(v => !v)}>
      <Text style={styles.action}>{showStatements ? 'Hide draft salary statement' : 'View draft salary statement'}</Text>
    </Pressable>
    {showStatements && (
      <View style={styles.statementBox}>
        <Text style={styles.title}>Monthly Draft Salary Statement ({activeMonthKey})</Text>
        <ReadState {...monthStatement} />
        {monthStatement.data && (
          <>
            <Text style={styles.body}>
              {label(monthStatement.data.state)} · Revision v{monthStatement.data.revision} · Generated {monthStatement.data.generatedAt.slice(0, 10)}
            </Text>
            {monthStatement.data.stale && (
              <Text style={styles.body}>This draft statement is stale and awaiting recalculation.</Text>
            )}
            <View style={styles.row}>
              <Metric name="Verified service" value={minutesLabel(monthStatement.data.verifiedServiceMinutes)} />
              <Metric name="Posted service earnings" value={paiseLabel(monthStatement.data.amounts.postedServiceEarningsPaise)} />
              <Metric name="Eligible guarantee" value={paiseLabel(monthStatement.data.amounts.proratedGuaranteePaise)} />
              <Metric name="Guarantee top-up" value={paiseLabel(monthStatement.data.amounts.guaranteeTopUpPaise)} />
              <Metric name="Incentives" value={paiseLabel(monthStatement.data.amounts.incentivePaise)} />
              <Metric name="Approved allowances" value={paiseLabel(monthStatement.data.amounts.approvedAllowancesPaise)} />
              <Metric name="Additional earnings" value={paiseLabel(monthStatement.data.amounts.authorizedAdditionalEarningsPaise)} />
              <Metric name="Draft gross salary" value={paiseLabel(monthStatement.data.amounts.draftGrossSalaryPaise)} />
              {monthStatement.data.approvalStatus && (
                <Metric name="Approval status" value={
                  monthStatement.data.approvalStatus === 'APPROVED' ? 'Approved Gross (Not Payable)'
                  : monthStatement.data.approvalStatus === 'PENDING_APPROVAL' ? 'Pending Approval'
                  : monthStatement.data.approvalStatus === 'REJECTED' ? 'Returned for Review'
                  : 'Draft (Not Submitted)'
                } />
              )}
              {monthStatement.data.approvedGrossSalaryPaise !== undefined && monthStatement.data.approvedGrossSalaryPaise !== null && (
                <Metric name="Approved gross salary" value={paiseLabel(monthStatement.data.approvedGrossSalaryPaise)} />
              )}
              <Metric name="Net payable salary" value="Unavailable (Not yet enabled)" />
              <Metric name="Salary paid" value="Unavailable" />
            </View>
            {monthStatement.data.postApprovalDiscrepancy && (
              <Text style={styles.body}>
                Post-approval discrepancy under review{monthStatement.data.discrepancyReasons?.length ? `: ${monthStatement.data.discrepancyReasons.map(label).join(', ')}` : '.'}
              </Text>
            )}
            {monthStatement.data.completeness.blockingReasons.length > 0 && (
              <Text style={styles.body}>
                Pending evidence: {monthStatement.data.completeness.blockingReasons.map(label).join(', ')}
              </Text>
            )}
          </>
        )}
        {statementList.data && statementList.data.length > 0 && (
          <View style={styles.row}>
            {statementList.data.map(item => (
              <Pressable key={item.periodKey} accessibilityRole="button" onPress={() => { setMonth(item.periodKey); const c = salaryMonthDate(item.periodKey, today); if (c) setSelected(c === today ? undefined : c); }}>
                <Text style={styles.action}>{item.periodKey} (v{item.revision})</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    )}
  </View>;
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 8, borderRadius: 14, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.border },
  title: { color: theme.colors.text, fontSize: 17, fontWeight: '700' },
  total: { color: theme.colors.primary, fontSize: 28, fontWeight: '700' },
  body: { color: theme.colors.text, fontSize: 14, lineHeight: 20 },
  input: { color: theme.colors.text, minWidth: 100, paddingHorizontal: 8, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8 },
  action: { color: theme.colors.primary, fontWeight: '700', paddingVertical: 12 },
  value: { color: theme.colors.primary, fontSize: 15, fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexGrow: 1, flexBasis: '42%' },
  statementBox: { marginTop: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, gap: 6 },
});
