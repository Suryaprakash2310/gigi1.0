import {
  buildPermittedMonths,
  compactTime,
  formatMonthName,
  localDate,
  resolveSalaryMonthDate,
  shiftMonthKey,
} from '@/screens/EmpDashboard/dashboardState';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { socket } from '@/socket/socket';
import {
  minutesLabel, paiseLabel, salaryError, salaryMessages,
  salaryGuaranteeSummary, salaryMonthlyEstimate, salaryStatements, salaryStatementByMonth,
  type ProviderPayrollStatement, type SalaryError,
} from '@/api/salary.api';
import { theme } from '@/theme/theme';

const friendly: Record<string, string> = {
  UNAVAILABLE: 'No estimate is available for this month',
  UNCONFIGURED: 'Guarantee policy is not configured',
  DISABLED_BY_POLICY: 'Guarantee is disabled by policy',
  NOT_CONFIGURED: 'Incentives have not been configured',
  PENDING_EVIDENCE: 'Waiting for checks',
  PENDING_REVIEW: 'Waiting for review',
  PROVISIONAL: 'Provisional estimate',
  COMPLETE_SHADOW_ESTIMATE: 'Estimate ready',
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
  date: string, session: string, revision: string, enabled: boolean): {
    data?: T; error?: SalaryError; loading: boolean; retry: () => void;
  } {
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
  return {
    data: selected?.data,
    error: selected?.error,
    loading: enabled && !selected,
    retry: () => setAttempt(value => value + 1),
  };
}

function Metric({ name, value }: { name: string; value: string | number | null | undefined }) {
  return <View style={styles.metric}><Text style={styles.metricLabel}>{name}</Text>
    <Text style={styles.value}>{value ?? 'Unavailable'}</Text></View>;
}

function ReadState({ loading, error, retry, translate }: { loading: boolean; error?: SalaryError; retry: () => void; translate?: (key: string) => string }) {
  if (loading) return <ActivityIndicator accessibilityLabel="Loading monthly salary estimate" color={theme.colors.primary} />;
  if (!error) return null;
  const text = error === 'disabled'
    ? (translate ? translate('stateDisabledTitle') : 'Monthly salary estimates are turned off.')
    : error === 'temporary'
      ? (translate ? translate('stateNetworkBody') : salaryMessages[error])
      : salaryMessages[error];
  return <View style={styles.stateBox}>
    <Text style={styles.body}>{text}</Text>
    {(error === 'temporary' || error === 'unavailable' || error === 'range') && (
      <Pressable accessibilityRole="button" onPress={retry} style={styles.retryPill}>
        <Text style={styles.retryText}>{translate ? translate('retry') : 'Retry'}</Text>
      </Pressable>
    )}
  </View>;
}

export default function MonthlySalary({ today, session, revision, language = 'en', translate, milestonesOnly }: {
  today: string; session: string; revision: string; language?: string; translate?: (key: string) => string; milestonesOnly?: boolean;
}) {
  const tr = (key: string, fallback: string) => (translate ? translate(key) : fallback);
  const currentMonthKey = today.slice(0, 7);
  const [selected, setSelected] = useState<string>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const date = selected ?? today;
  const activeMonthKey = date.slice(0, 7);

  const selectMonthKey = (monthKey: string) => {
    const chosen = resolveSalaryMonthDate(monthKey, today);
    if (!chosen) return;
    setSelected(chosen === today ? undefined : chosen);
    setPickerOpen(false);
  };

  const [expanded, setExpanded] = useState(false);
  const [showStatements, setShowStatements] = useState(false);
  const estimate = useMonthlyRead(salaryMonthlyEstimate, date, session, revision, true);
  const eligibility = useMonthlyRead(salaryGuaranteeSummary, date, session, revision, expanded);
  const statementList = useMonthlyRead<ProviderPayrollStatement[]>(
    (_d, s, sig) => salaryStatements(s, sig),
    date, session, revision, showStatements,
  );
  const monthStatement = useMonthlyRead<ProviderPayrollStatement>(
    (d, s, sig) => salaryStatementByMonth(d.slice(0, 7), s, sig),
    date, session, revision, showStatements,
  );

  const data = estimate.data;
  const row = data?.throughDate;
  const guarantee = row?.guarantee;
  const rules = row?.incentives.rules.filter(rule => rule.includedInMonth) ?? [];

  if (milestonesOnly && translate) {
    const milestones = rules.filter(rule => rule.kind === 'MONTHLY_SLAB');
    const duration = (n?: number | null) => compactTime(n, language, translate('unavailable'));
    const state = (status: string) => {
      if (status === 'ACHIEVED_PROVISIONALLY') return translate('provisional');
      if (status === 'ELIGIBLE') return translate('eligible');
      if (status === 'INELIGIBLE') return translate('ineligible');
      if (status.startsWith('PENDING')) return translate('pending');
      if (['UNAVAILABLE', 'UNCONFIGURED', 'NOT_CONFIGURED', 'DISABLED_BY_POLICY'].includes(status)) return translate('unavailable');
      return label(status);
    };
    const emptyReason = data?.reasonCodes?.includes('NO_ACTIVE_ENROLLMENT') || data?.reasonCodes?.includes('NO_PILOT_COVERAGE')
      ? translate('stateNoEnrollmentBody')
      : data?.reasonCodes?.some(code => ['MIXED_OR_MISSING_MONTH_TERMS', 'PINNED_TERMS_UNAVAILABLE'].includes(code))
        ? translate('stateMissingCalendarBody')
        : state(row?.incentives.status?.startsWith('PENDING') ? row.incentives.status : 'UNAVAILABLE');
    return <View style={styles.card}>
      <Text style={styles.title}>{translate('bonus')}</Text>
      <ReadState {...estimate} translate={translate} />
      {!estimate.loading && !estimate.error && !milestones.length &&
        <Text style={styles.body}>{emptyReason}</Text>}
      {milestones.map((rule, index) => <View key={index} style={styles.bonus}>
        <View style={styles.milestoneHeader}>
          <Text style={styles.milestoneState}>{state(rule.status)}</Text>
          <Text style={styles.value}>
            {translate('bonusEstimate')} · {rule.estimatedRulePaise == null ? translate('unavailable') : paiseLabel(rule.estimatedRulePaise)}
          </Text>
        </View>
        <View style={styles.step}>
          <View style={[styles.dot, rule.achievedMilestoneMinutes != null && styles.reached]} />
          <Text style={styles.stepLabel}>{translate('achieved')} · {duration(rule.achievedMilestoneMinutes)}</Text>
        </View>
        <View style={styles.step}>
          <View style={styles.dot} />
          <Text style={styles.stepLabel}>{translate('milestone')} · {duration(rule.nextMilestoneMinutes)}</Text>
        </View>
        {rule.remainingMinutes != null && (
          <Text style={styles.remainingTag}>{translate('left')} · {duration(rule.remainingMinutes)}</Text>
        )}
      </View>)}
      {!!milestones.length && <Text style={styles.mutedText}>{translate('highest')}</Text>}
    </View>;
  }

  const prevMonthKey = shiftMonthKey(activeMonthKey, -1);
  const nextMonthKey = shiftMonthKey(activeMonthKey, 1);
  const canStepPrev = !!prevMonthKey && prevMonthKey >= '2024-01' && !!resolveSalaryMonthDate(prevMonthKey, today);
  const canStepNext = !!nextMonthKey && !!resolveSalaryMonthDate(nextMonthKey, today);
  const statementMonthKeys = (statementList.data ?? []).map(item => item.periodKey);
  const monthOptions = buildPermittedMonths(today, 18, statementMonthKeys, '2024-01');
  const activeMonthLabel = formatMonthName(activeMonthKey, language);

  return <View style={styles.card}>
    <Text style={styles.title}>{tr('earnings', 'Estimated monthly salary')}</Text>
    <Text style={styles.total}>{row?.estimatedMonthlySalaryPaise == null ? tr('unavailable', 'Unavailable') : paiseLabel(row.estimatedMonthlySalaryPaise)}</Text>
    <Text style={styles.mutedText}>{localDate(date, language)} · {tr('estimateOnlyNote', 'Estimate only')}</Text>

    <View style={styles.monthBar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr('previousMonth', 'Previous month')}
        disabled={!canStepPrev}
        onPress={() => { if (prevMonthKey) selectMonthKey(prevMonthKey); }}
        style={[styles.monthArrow, !canStepPrev && styles.monthArrowDisabled]}
      >
        <Text style={[styles.monthArrowText, !canStepPrev && styles.monthArrowTextDisabled]}>‹</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr('selectMonth', 'Select month')}
        onPress={() => setPickerOpen(true)}
        style={styles.monthCenter}
      >
        <Text style={styles.monthCenterLabel}>{activeMonthLabel}</Text>
        <Text style={styles.monthCenterSub}>{tr('selectMonth', 'Select month')} ▾</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr('nextMonth', 'Next month')}
        disabled={!canStepNext}
        onPress={() => { if (nextMonthKey) selectMonthKey(nextMonthKey); }}
        style={[styles.monthArrow, !canStepNext && styles.monthArrowDisabled]}
      >
        <Text style={[styles.monthArrowText, !canStepNext && styles.monthArrowTextDisabled]}>›</Text>
      </Pressable>
    </View>

    {selected && (
      <Pressable
        accessibilityRole="button"
        onPress={() => setSelected(undefined)}
        style={styles.resetMonthPill}
      >
        <Text style={styles.resetMonthText}>{tr('currentMonth', 'Current month')}</Text>
      </Pressable>
    )}

    <Modal
      visible={pickerOpen}
      transparent
      animationType="fade"
      onRequestClose={() => setPickerOpen(false)}
    >
      <Pressable style={styles.modalBackdrop} onPress={() => setPickerOpen(false)}>
        <Pressable style={styles.modalCard} onPress={() => {}}>
          <Text style={styles.title}>{tr('selectMonth', 'Select month')}</Text>
          <ScrollView style={styles.monthList} showsVerticalScrollIndicator={false}>
            {monthOptions.map(option => {
              const isSelected = option.monthKey === activeMonthKey;
              return (
                <Pressable
                  key={option.monthKey}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => selectMonthKey(option.monthKey)}
                  style={[styles.monthOption, isSelected && styles.monthOptionSelected]}
                >
                  <Text style={[styles.monthOptionText, isSelected && styles.monthOptionTextSelected]}>
                    {language === 'ta' ? option.labelTa : option.labelEn}
                  </Text>
                  <Text style={[styles.monthOptionTag, isSelected && styles.monthOptionTextSelected]}>
                    {option.isCurrent ? tr('currentMonth', 'Current month') : option.monthKey}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Pressable accessibilityRole="button" onPress={() => setPickerOpen(false)} style={styles.modalCloseBtn}>
            <Text style={styles.modalCloseText}>{tr('ok', 'OK')}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>

    <ReadState {...estimate} translate={translate} />
    {data && <Text style={styles.body}>{label(row?.financialReadiness ?? data.status)}</Text>}
    {data?.reasonCodes.filter(code => Object.prototype.hasOwnProperty.call(publicReasons, code)).map(code =>
      <Text style={styles.body} key={code}>{publicReasons[code]}</Text>)}
    {row && <>
      <View style={styles.row}>
        <Metric name="Posted service earnings" value={paiseLabel(row.postedServiceEarningsPaise)} />
        <Metric name="Monthly guarantee" value={paiseLabel(guarantee?.configuredMonthlyGuaranteePaise)} />
        <Metric name="Eligible minimum guarantee" value={paiseLabel(guarantee?.proratedGuaranteePaise)} />
        <Metric name="Guarantee top-up" value={paiseLabel(row.guaranteeTopUpPaise)} />
        <Metric name="Estimated incentives" value={paiseLabel(row.incentivePaise)} />
        <Metric name="Service awaiting posting" value={minutesLabel(row.pendingPostingMinutes)} />
        <Metric name="Verified service" value={minutesLabel(row.verifiedServiceMinutes)} />
      </View>
      <Text style={styles.body}>When eligible, the guarantee top-up covers the gap between posted service earnings and your eligible minimum.</Text>
      <Text style={styles.body}>Guarantee · {label(row.guaranteeStatus)}</Text>
      <Text style={styles.title}>Incentives</Text>
      <Text style={styles.body}>{label(row.incentives.status)}.{rules.some(rule => rule.kind === 'MONTHLY_SLAB') && translate && ' ' + translate('highest')}</Text>
      {rules.filter(rule => rule.kind === 'MONTHLY_SLAB').map((rule, index) => <View key={index} style={styles.row}>
        <Metric name="Achieved milestone" value={minutesLabel(rule.achievedMilestoneMinutes)} />
        <Metric name="Monthly rule estimate" value={paiseLabel(rule.estimatedRulePaise)} />
        <Metric name="Next milestone" value={minutesLabel(rule.nextMilestoneMinutes)} />
        <Metric name="Verified service remaining" value={minutesLabel(rule.remainingMinutes)} />
      </View>)}
      {expanded && rules.filter(rule => rule.kind !== 'MONTHLY_SLAB').map((rule, index) =>
        <Text key={index} style={styles.body}>{label(rule.kind)}{rule.creditDate ? ' · ' + rule.creditDate : ''} · {label(rule.status)} · {paiseLabel(rule.estimatedRulePaise)} before other bonuses</Text>)}
    </>}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}>
      <Text style={styles.action}>{expanded ? 'Hide eligibility and incentive details' : 'Show eligibility and incentive details'}</Text>
    </Pressable>
    {expanded && <>
      <ReadState {...eligibility} translate={translate} />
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
        <ReadState {...monthStatement} translate={translate} />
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
              <Metric name="Monthly guarantee" value={paiseLabel(monthStatement.data.amounts.configuredMonthlyGuaranteePaise)} />
              <Metric name="Eligible guarantee" value={paiseLabel(monthStatement.data.amounts.proratedGuaranteePaise)} />
              <Metric name="Guarantee top-up" value={paiseLabel(monthStatement.data.amounts.guaranteeTopUpPaise)} />
              <Metric name="Incentives" value={paiseLabel(monthStatement.data.amounts.incentivePaise)} />
              <Metric name="Approved allowances" value={paiseLabel(monthStatement.data.amounts.approvedAllowancesPaise)} />
              <Metric name="Additional earnings" value={paiseLabel(monthStatement.data.amounts.authorizedAdditionalEarningsPaise)} />
              <Metric name="Draft gross salary" value={paiseLabel(monthStatement.data.amounts.draftGrossSalaryPaise)} />
              {monthStatement.data.approvalStatus && (
                <Metric name="Approval status" value={
                  monthStatement.data.manualSettlement
                    ? (monthStatement.data.manualSettlement.paymentStatus === 'PAID'
                        ? 'Approved & Paid'
                        : monthStatement.data.manualSettlement.paymentStatus === 'PARTIALLY_PAID'
                          ? 'Approved · Partially Paid'
                          : 'Approved & Payable')
                    : monthStatement.data.approvalStatus === 'APPROVED' ? 'Approved Gross (Not Payable)'
                    : monthStatement.data.approvalStatus === 'PENDING_APPROVAL' ? 'Pending Approval'
                    : monthStatement.data.approvalStatus === 'REJECTED' ? 'Returned for Review'
                    : 'Draft (Not Submitted)'
                } />
              )}
              {monthStatement.data.approvedGrossSalaryPaise !== undefined && monthStatement.data.approvedGrossSalaryPaise !== null && (
                <Metric name="Approved gross salary" value={paiseLabel(monthStatement.data.approvedGrossSalaryPaise)} />
              )}
              <Metric
                name={monthStatement.data.manualSettlement ? 'Final payable salary' : 'Net payable salary'}
                value={monthStatement.data.manualSettlement
                  ? paiseLabel(monthStatement.data.manualSettlement.finalPayablePaise)
                  : 'Unavailable (Not yet enabled)'}
              />
              {monthStatement.data.manualSettlement && (
                <Metric
                  name="Payment status"
                  value={
                    monthStatement.data.manualSettlement.paymentStatus === 'PAID'
                      ? 'Paid'
                      : monthStatement.data.manualSettlement.paymentStatus === 'PARTIALLY_PAID'
                        ? 'Partially Paid'
                        : 'Unpaid (Awaiting Bank Transfer)'
                  }
                />
              )}
              <Metric
                name="Salary paid"
                value={monthStatement.data.manualSettlement
                  ? paiseLabel(monthStatement.data.manualSettlement.paidAmountPaise)
                  : 'Unavailable'}
              />
              {monthStatement.data.manualSettlement && (
                <Metric
                  name="Remaining balance"
                  value={paiseLabel(monthStatement.data.manualSettlement.remainingBalancePaise)}
                />
              )}
              {monthStatement.data.manualSettlement?.lastPaymentAt && (
                <Metric
                  name="Last payment date"
                  value={localDate(monthStatement.data.manualSettlement.lastPaymentAt, language)}
                />
              )}
            </View>
            {monthStatement.data.manualSettlement && (
              <Text style={styles.mutedText}>
                Salaries are paid manually via company bank transfer or UPI after monthly approval.
              </Text>
            )}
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
              <Pressable key={item.periodKey} accessibilityRole="button" onPress={() => selectMonthKey(item.periodKey)}>
                <Text style={styles.action}>{formatMonthName(item.periodKey, language, true)} (v{item.revision})</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    )}
    {currentMonthKey !== activeMonthKey && null}
  </View>;
}

const styles = StyleSheet.create({
  bonus: { backgroundColor: '#EDF6EE', borderRadius: 14, padding: 14, gap: 10 },
  milestoneHeader: { gap: 4 },
  milestoneState: { color: '#075331', fontSize: 13, fontWeight: '700' },
  step: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  stepLabel: { flex: 1, color: '#033921', fontSize: 15, fontWeight: '500' },
  remainingTag: { color: '#37584A', fontSize: 14, fontWeight: '600' },
  dot: { width: 14, height: 14, borderRadius: 7, borderColor: '#087347', borderWidth: 2 },
  reached: { backgroundColor: '#087347' },
  card: { padding: 16, gap: 10, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E0E9E2' },
  title: { color: '#033921', fontSize: 17, fontWeight: '700' },
  total: { color: '#033921', fontSize: 30, fontWeight: '800', fontVariant: ['tabular-nums'] },
  body: { color: theme.colors.text, fontSize: 15 },
  mutedText: { color: '#526B5D', fontSize: 13 },
  metricLabel: { color: '#526B5D', fontSize: 13 },
  stateBox: { backgroundColor: '#F5F8F4', padding: 12, borderRadius: 12, gap: 8 },
  retryPill: { alignSelf: 'flex-start', minHeight: 40, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, backgroundColor: '#033921', justifyContent: 'center' },
  retryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  monthBar: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F2F7F3', borderRadius: 14, padding: 6, borderWidth: 1, borderColor: '#D6E4DA' },
  monthArrow: { width: 44, height: 44, borderRadius: 10, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#D6E4DA' },
  monthArrowDisabled: { opacity: 0.45 },
  monthArrowText: { fontSize: 22, fontWeight: '700', color: '#033921' },
  monthArrowTextDisabled: { color: '#94A3B8' },
  monthCenter: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  monthCenterLabel: { fontSize: 16, fontWeight: '700', color: '#033921' },
  monthCenterSub: { fontSize: 12, fontWeight: '600', color: '#075331' },
  resetMonthPill: { alignSelf: 'flex-start', backgroundColor: '#EDF6EE', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  resetMonthText: { color: '#075331', fontSize: 13, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalCard: { width: '100%', maxWidth: 380, maxHeight: '76%', backgroundColor: '#FFFFFF', borderRadius: 20, padding: 18, gap: 12 },
  monthList: { maxHeight: 340 },
  monthOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, marginBottom: 6, backgroundColor: '#F5F8F4' },
  monthOptionSelected: { backgroundColor: '#033921' },
  monthOptionText: { fontSize: 15, fontWeight: '600', color: '#033921' },
  monthOptionTag: { fontSize: 12, color: '#526B5D' },
  monthOptionTextSelected: { color: '#FFFFFF' },
  modalCloseBtn: { minHeight: 48, borderRadius: 12, backgroundColor: '#EDF6EE', alignItems: 'center', justifyContent: 'center' },
  modalCloseText: { fontSize: 15, fontWeight: '700', color: '#033921' },
  action: { minHeight: 48, color: theme.colors.primary, fontWeight: '700', paddingVertical: 12 },
  value: { color: theme.colors.primary, fontSize: 15, fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexGrow: 1, flexBasis: '42%' },
  statementBox: { marginTop: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, gap: 6 },
});
