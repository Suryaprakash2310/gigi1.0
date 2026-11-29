import React from 'react';
import { StyleSheet, Text } from 'react-native';
import type { AttendanceRecord } from '@/api/shiftAttendance.api';
import { theme } from '@/theme/theme';
import { attendanceLabels, breakMinutes } from '@/utils/shiftAttendance';
import { attendanceTimeLabel, durationLabel } from '@/utils/shiftReservations';

export default function AttendanceDetails({ record, now = Date.now() }: { record: AttendanceRecord; now?: number }) {
  return (
    <>
      <Text style={styles.status}>
        {attendanceLabels[record.status]}{record.late ? ' · Late' : ''}
      </Text>
      {record.checkedInAt && <Text style={styles.body}>Checked in {attendanceTimeLabel(record.checkedInAt)}</Text>}
      {record.checkedOutAt && <Text style={styles.body}>Checked out {attendanceTimeLabel(record.checkedOutAt)}</Text>}
      {!!record.breaks.length && (
        <Text style={styles.body}>Total break time {durationLabel(breakMinutes(record, now))}</Text>
      )}
      {record.breaks.map((pause, index) => (
        <Text key={index} style={styles.body}>
          Break {index + 1} · {attendanceTimeLabel(pause.startsAt)}
          {pause.endsAt ? ` to ${attendanceTimeLabel(pause.endsAt)}` : ' · In progress'}
        </Text>
      ))}
      {record.earlyLogout && <Text style={styles.body}>Checked out before shift end</Text>}
      {record.overtimeMinutes > 0 && (
        <Text style={styles.body}>Time after shift end {durationLabel(record.overtimeMinutes)}</Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  status: { ...theme.typography.body, fontWeight: '600', color: theme.colors.primary },
  body: { ...theme.typography.body, color: theme.colors.text },
});
