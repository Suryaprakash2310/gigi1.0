import { useTranslation } from 'react-i18next';
import { localClock, localDate } from '@/screens/EmpDashboard/dashboardState';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { AttendanceRecord } from '@/api/shiftAttendance.api';
import { theme } from '@/theme/theme';
import {
  attendanceLabels,
  breakMinutes,
  canAccrueLiveBreak,
  isDelayedCheckoutRecord,
  isExpiredUnresolvedRecord,
  isPendingReviewRecord,
  isRecoveredRecord,
  type AttendanceAvailabilityHint,
} from '@/utils/shiftAttendance';
import { durationLabelLocalized } from '@/utils/shiftReservations';

export default function AttendanceDetails({
  record,
  now = Date.now(),
  dashboard,
  availability,
}: {
  dashboard?: boolean;
  record: AttendanceRecord;
  now?: number;
  availability?: AttendanceAvailabilityHint;
}) {
  const { t, i18n } = useTranslation('provider');
  const lang = i18n.language;
  const when = (value: string) => localDate(value, lang, false) + ' · ' + localClock(value, lang);
  const statusMap = {
    NOT_CHECKED_IN: 'notChecked',
    CHECKED_IN: 'checkedIn',
    CHECKED_OUT: 'checkedOut',
    ON_BREAK: 'break',
    MISSED: 'missed',
  } as const;
  const recovered = isRecoveredRecord(record);
  const expiredUnresolved = isExpiredUnresolvedRecord(record, now, availability);
  const delayedCheckout = isDelayedCheckoutRecord(record);
  const pendingReview = isPendingReviewRecord(record);
  const continuation = record.lifecycle === 'CONTINUATION' || !!record.carriedFromReservationId;
  const liveBreakAllowed = canAccrueLiveBreak(record, now, availability);
  const statusText = recovered
    ? t('statusRecoveredShift')
    : (t(statusMap[record.status]) || attendanceLabels[record.status]);
  const totalBreakMins = breakMinutes(record, now, availability);
  const hasUnclosedBreak = record.breaks.some(pause => !pause.endsAt);

  return (
    <View style={styles.wrap}>
      {dashboard && !recovered && !expiredUnresolved && record.status === 'CHECKED_IN' && record.checkedInAt ? (
        <Text style={styles.status}>
          {t('checkedIn')} · {localClock(record.checkedInAt, lang)}{record.late ? ' · ' + t('late') : ''}
        </Text>
      ) : (
        <Text style={styles.status}>
          {statusText}{record.late ? ' · ' + t('late') : ''}
        </Text>
      )}
      {continuation && (
        <Text style={styles.body}>{t('continuousCarriedFrom')}</Text>
      )}
      {record.checkedInAt && (!dashboard || recovered || expiredUnresolved || record.status !== 'CHECKED_IN') && (
        <Text style={styles.body}>{t('checkedInAtLabel')}: {when(record.checkedInAt)}</Text>
      )}
      {record.checkedOutAt ? (
        <Text style={styles.body}>{t('checkedOutAtLabel')}: {when(record.checkedOutAt)}</Text>
      ) : recovered ? (
        <Text style={styles.body}>{t('checkedOutAtLabel')}: {t('checkedOutNotRecorded')}</Text>
      ) : null}
      {!!record.breaks.length && (
        <Text style={styles.body}>
          {t('totalBreakLabel')}: {durationLabelLocalized(totalBreakMins, lang)}
          {hasUnclosedBreak && !liveBreakAllowed ? ` · ${t('unclosedBreakLabel')}` : ''}
        </Text>
      )}
      {record.breaks.map((pause, index) => (
        <Text key={index} style={styles.body}>
          {t('breakItemLabel')} {index + 1} · {when(pause.startsAt)}
          {pause.endsAt
            ? ` ${t('breakToLabel')} ${when(pause.endsAt)}`
            : ` · ${t(liveBreakAllowed ? 'inProgressLabel' : 'unclosedBreakLabel')}`}
        </Text>
      ))}
      {record.earlyLogout && <Text style={styles.body}>{t('earlyLogoutLabel')}</Text>}
      {recovered ? (
        <View style={styles.warningBox}>
          <Text style={styles.warningTitle}>{t('statusRecoveredShift')}</Text>
          {!!record.recovery?.at && (
            <Text style={styles.noteText}>{t('recoveryClosedAtLabel')}: {when(record.recovery.at)}</Text>
          )}
          <Text style={styles.noteText}>{t('statusPendingReview')}</Text>
          <Text style={styles.noteText}>{t('recoveryNotCheckoutNote')}</Text>
        </View>
      ) : delayedCheckout ? (
        <View style={styles.warningBox}>
          {record.overtimeMinutes > 0 && (
            <Text style={styles.warningTitle}>
              {t('postShiftObservedLabel')}: {durationLabelLocalized(record.overtimeMinutes, lang)}
            </Text>
          )}
          <Text style={record.overtimeMinutes > 0 ? styles.noteText : styles.warningTitle}>
            {t('delayedCheckoutWarning')}
          </Text>
          <Text style={styles.noteText}>{t('postShiftNonVerifiedNote')}</Text>
        </View>
      ) : expiredUnresolved || pendingReview ? (
        <View style={styles.warningBox}>
          <Text style={styles.warningTitle}>
            {t(expiredUnresolved ? 'statusExpiredUnresolved' : 'statusPendingReview')}
          </Text>
          {record.overtimeMinutes > 0 && (
            <Text style={styles.noteText}>
              {t('postShiftObservedLabel')}: {durationLabelLocalized(record.overtimeMinutes, lang)} · {t('postShiftNonVerifiedNote')}
            </Text>
          )}
        </View>
      ) : record.overtimeMinutes > 0 ? (
        <View style={styles.noteBox}>
          <Text style={styles.body}>
            {t('postShiftObservedLabel')}: {durationLabelLocalized(record.overtimeMinutes, lang)}
          </Text>
          <Text style={styles.noteText}>{t('postShiftNonVerifiedNote')}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  status: { ...theme.typography.body, fontWeight: '600', color: theme.colors.primary },
  body: { ...theme.typography.body, color: theme.colors.text },
  noteBox: { marginTop: 4, padding: 8, borderRadius: 10, backgroundColor: '#F4F7F4', gap: 2 },
  warningBox: { marginTop: 4, padding: 10, borderRadius: 10, backgroundColor: '#FFF7E6', borderWidth: 1, borderColor: '#F3C97A', gap: 3 },
  warningTitle: { fontSize: 14, fontWeight: '700', color: '#7A4300' },
  noteText: { fontSize: 13, color: '#526B5D', lineHeight: 18 },
});
