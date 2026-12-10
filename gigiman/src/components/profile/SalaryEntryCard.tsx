import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { NavigationProp, useNavigation } from '@react-navigation/native';
import { hasSalaryExperience, useSalarySummary } from '@/context/SalarySession';
import { minutesLabel, paiseLabel } from '@/api/salary.api';
import { theme } from '@/theme/theme';

export function SalaryEntryCard({ location }: { location: 'home' | 'shifts' }) {
  const navigation = useNavigation<NavigationProp<{ Earnings: undefined; ProfileTab: { screen: 'Earnings'; initial: false } }>>();
  const { report } = useSalarySummary();
  const today = report?.periods.day;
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
      <Text style={styles.title}>{location === 'home' ? 'Today’s service progress' : 'Service targets'}</Text>
      {location === 'home' ? (
        <>
          <Text style={styles.text}>Verified service · {minutesLabel(today.throughDate.verifiedServiceMinutes)}</Text>
          <Text style={styles.text}>Target · {minutesLabel(today.target.throughDate.totals?.targetMinutes)}</Text>
          <Text style={styles.text}>Remaining · {minutesLabel(today.achievementThroughDate.remainingMinutes)}</Text>
          <Text style={styles.text}>Posted preview earnings · {paiseLabel(today.throughDate.shadowEarnings.postedEarningsPaise)}</Text>
        </>
      ) : (
        <Text style={styles.text}>Today’s service target · {minutesLabel(today.target.throughDate.totals?.targetMinutes)}. Reservations and attendance are tracked separately.</Text>
      )}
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
  button: { minHeight: 44, justifyContent: 'center' },
  link: { color: theme.colors.primary, fontWeight: '700' },
});
