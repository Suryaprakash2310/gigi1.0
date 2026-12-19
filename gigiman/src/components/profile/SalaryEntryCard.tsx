import { ServiceProgress } from './ServiceProgress';
import { useTranslation } from 'react-i18next';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { NavigationProp, useNavigation } from '@react-navigation/native';
import { hasSalaryExperience, useSalarySummary } from '@/context/SalarySession';
import { minutesLabel } from '@/api/salary.api';
import { theme } from '@/theme/theme';

export function SalaryEntryCard({ location, onJobs, completedJobs }: { completedJobs?: number; onJobs?: () => void; location: 'home' | 'shifts' }) {
  const navigation = useNavigation<NavigationProp<{ Earnings: undefined; ProfileTab: { screen: 'Earnings'; initial: false } }>>();
  const { t } = useTranslation("provider");
  const { report, error, loading, refresh } = useSalarySummary();
  const today = report?.periods.day;
  if (location === 'home') {
    if (today && report) return <ServiceProgress compact period={today} date={report.date} onJobs={onJobs} completedJobs={completedJobs} />;
    const statusText = loading
      ? t('loading')
      : error === 'disabled'
        ? t('stateDisabledTitle')
        : error
          ? t('failed')
          : t('missing');
    return <View style={styles.card}>
      <Text style={styles.title}>{t('today')}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.text}>{statusText}</Text>
      <Pressable accessibilityRole="button" style={styles.button} onPress={onJobs}>
        <Text style={styles.link}>{t('jobs')} · {completedJobs ?? t('unavailable')} ›</Text>
      </Pressable>
      {error && error !== 'disabled' && <Pressable accessibilityRole="button" style={styles.button} onPress={() => refresh(true)}>
        <Text style={styles.link}>{t('retry')}</Text></Pressable>}
    </View>;
  }
  if (!hasSalaryExperience(report) || !today) return null;
  const open = () => {
    if (navigation.getState().routeNames.includes('Earnings')) {
      navigation.navigate('Earnings');
    } else {
      navigation.navigate('ProfileTab', { screen: 'Earnings', initial: false });
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Service targets</Text>
      <Text style={styles.text}>Today’s service target · {minutesLabel(today.target.throughDate.totals?.targetMinutes)}. Reservations and attendance are tracked separately.</Text>
      <Pressable accessibilityRole="button" onPress={open} style={styles.button}>
        <Text style={styles.link}>View earnings preview</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginVertical: 8, padding: 16, borderRadius: 14, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.border },
  title: { color: theme.colors.text, fontSize: 16, fontWeight: '700', marginBottom: 6 },
  text: { color: theme.colors.text, marginVertical: 2 },
  button: { minHeight: 48, justifyContent: 'center' },
  link: { color: theme.colors.primary, fontWeight: '700' },
});
