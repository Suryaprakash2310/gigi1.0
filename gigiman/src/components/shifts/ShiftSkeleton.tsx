import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useReducedMotion } from '@/hooks/useReducedMotion';

export function ShiftSkeleton() {
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(0.65)).current;

  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(0.7);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.92, duration: 680, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.45, duration: 680, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity, reducedMotion]);

  return (
    <View style={styles.wrap} accessible accessibilityLabel="Loading shifts">
      <View style={styles.dateRow}>
        {[0, 1, 2, 3].map(item => (
          <Animated.View key={item} style={[styles.dateChip, { opacity }]} />
        ))}
      </View>
      {[0, 1, 2].map(card => (
        <Animated.View key={card} style={[styles.card, { opacity }]}>
          <View style={styles.row}>
            <View style={styles.iconCircle} />
            <View style={{ flex: 1, gap: 8 }}>
              <View style={[styles.line, { width: '58%' }]} />
              <View style={[styles.line, { width: '40%', height: 12 }]} />
            </View>
          </View>
          <View style={[styles.line, { width: '74%', height: 18 }]} />
          <View style={styles.buttonBar} />
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  dateRow: { flexDirection: 'row', gap: 10 },
  dateChip: { width: 72, height: 64, borderRadius: 16, backgroundColor: '#DCE8DF' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2ECE5',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconCircle: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#E5EFE8' },
  line: { height: 14, borderRadius: 7, backgroundColor: '#E5EFE8' },
  buttonBar: { height: 48, borderRadius: 14, backgroundColor: '#DCE8DF', marginTop: 4 },
});
