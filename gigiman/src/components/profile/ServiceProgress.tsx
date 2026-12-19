import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { paiseLabel, PeriodReport, progressWidth } from '@/api/salary.api';
import { targetView, compactTime, localDate } from '@/screens/EmpDashboard/dashboardState';

export function LanguageButton() {
  const { i18n } = useTranslation('provider');
  const tamil = i18n.language === 'ta';
  return <Pressable accessibilityRole="button" onPress={() => void i18n.changeLanguage(tamil ? 'en' : 'ta')}
    style={s.language}><Ionicons name="language-outline" color="#033921" size={19} />
    <Text style={s.link}>{tamil ? 'English' : 'தமிழ்'}</Text></Pressable>;
}

export function ServiceProgress({ period, date, onJobs, completedJobs, compact = false, range = 'day' }: {
  period: PeriodReport; date: string; completedJobs?: number; onJobs?: () => void; compact?: boolean;
  range?: 'day' | 'week' | 'month';
}) {
  const { t, i18n } = useTranslation('provider');
  const { goal, completed, points, left, message } = targetView(period);
  const metrics = period.throughDate;
  const money = metrics.shadowEarnings.postedEarningsPaise;
  const pending = !!metrics.awaitingPostingMinutes || !!metrics.shadowEarnings.reasonCodes.length;
  const duration = (n?: number | null) => compactTime(n, i18n.language, t('unavailable'));
  const percent = points == null ? null : Number((points / 100).toFixed(2)) + '%';
  const earnings = <View style={s.row}>
    <View style={s.cell}>
      <Text style={s.label}>{t('estimate')}</Text>
      <Text style={money == null ? s.link : s.money}>{money == null ? t('unavailable') : paiseLabel(money).replace(/\.00$/, '')}</Text>
      {pending && <Text style={s.pending}>{t('pending')}</Text>}
    </View>
    {onJobs && <Pressable style={s.jobs} accessibilityRole="button" onPress={onJobs}>
      <Text style={s.label}>{t('jobs')} ›</Text>
      <Text style={s.number}>{metrics.verifiedFulfillmentCount ?? completedJobs ?? t('unavailable')}</Text>
    </Pressable>}
  </View>;
  const multiDay = range !== 'day';
  return <View style={s.card}>
    <View style={s.row}>
      <Text style={s.heading}>{t(compact ? 'today' : 'target')}</Text>
      <Text style={s.label}>{multiDay ? t('through') + ' ' : ''}{localDate(date, i18n.language)}</Text>
    </View>
    {compact && earnings}
    <View style={s.panel}>
      <View style={s.row}>
        <Text style={s.link}>{t(multiDay ? 'goal' : compact ? 'target' : 'hours')}</Text>
        {percent && <Text style={s.percent}>{percent}</Text>}
      </View>
      <View style={s.times} accessible accessibilityLabel={t('hours') + ' ' + duration(completed) + ', ' + t('goal') + ' ' + duration(goal)}>
        <Text style={[s.big, i18n.language === 'ta' && { fontSize: 19 }]}>{duration(completed)}</Text>
        {goal != null && goal > 0 && <Text style={s.total}>/ {duration(goal)}</Text>}
      </View>
      {percent && points != null && <View style={s.track} accessible accessibilityRole="progressbar"
        accessibilityLabel={t('target')} accessibilityValue={{ text: percent }}>
        <View style={[s.fill, { width: `${progressWidth(points)}%` }]} /></View>}
      {goal != null && goal > 0 && message !== 'done' && left != null &&
        <Text style={s.label}>{t('left')} · {duration(left)}</Text>}
      {message !== 'keep' && <Text style={s.link}>{t(period.target.throughDate.coverage === 'INCOMPLETE' ? 'incomplete' : message)}</Text>}
    </View>
    {multiDay && <View style={s.row}>
      <Text style={s.label}>{t(range === 'week' ? 'weekGoal' : 'monthGoal')}</Text>
      <Text style={s.link}>{duration(period.target.fullPeriod.totals?.targetMinutes)}</Text>
    </View>}
    {!compact && <View style={s.divider}>{earnings}</View>}
  </View>;
}

const s = StyleSheet.create({
  card: { padding: 16, borderRadius: 18, borderWidth: 1, borderColor: '#E0E9E2', backgroundColor: 'white', gap: 14 },
  language: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, minHeight: 48 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cell: { flexBasis: 140, flexGrow: 1, gap: 4 },
  jobs: { flexBasis: 107, flexGrow: 1, minHeight: 48, gap: 4 },
  panel: { backgroundColor: '#EDF6EE', padding: 14, borderRadius: 14, gap: 10 },
  label: { fontSize: 15, color: '#405B4C', flexShrink: 1 },
  pending: { fontSize: 14, color: '#854600' },
  link: { fontSize: 16, fontWeight: '600', color: '#075331', flexShrink: 1 },
  heading: { color: '#033921', fontSize: 19, fontWeight: '600', flexShrink: 1 },
  money: { fontSize: 34, fontWeight: '700', color: '#033921', fontVariant: ['tabular-nums'] },
  number: { color: '#033921', fontSize: 21, fontWeight: '600' },
  times: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 },
  big: { color: '#033921', fontSize: 23, fontWeight: '700' },
  total: { color: '#37584A', fontSize: 17, fontWeight: '500' },
  percent: { color: 'white', backgroundColor: '#075331', paddingVertical: 4, paddingHorizontal: 10, borderRadius: 12, fontWeight: '600', fontSize: 15, overflow: 'hidden' },
  divider: { borderTopWidth: 1, borderColor: '#E0E9E2', paddingTop: 14 },
  track: { height: 12, backgroundColor: '#CDDFD3', borderRadius: 6, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 6, backgroundColor: '#087347' },
});
