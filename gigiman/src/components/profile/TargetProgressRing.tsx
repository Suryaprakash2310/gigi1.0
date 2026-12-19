import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle } from 'react-native-svg';
import { progressRingMetrics } from '@/screens/EmpDashboard/dashboardState';

const AnimatedCircle = typeof Animated?.createAnimatedComponent === 'function' && Circle
  ? Animated.createAnimatedComponent(Circle)
  : Circle;

export type TargetProgressRingProps = {
  points: number | null | undefined;
  goal: number | null | undefined;
  completed: number | null | undefined;
  completedLabel: string;
  targetLabel: string;
  statusLabel: string;
  overTargetLabel?: string;
  unavailableLabel?: string;
  size?: number;
  strokeWidth?: number;
  accentColor?: string;
};

export function TargetProgressRing({
  points,
  goal,
  completed,
  completedLabel,
  targetLabel,
  statusLabel,
  overTargetLabel = 'Above target!',
  unavailableLabel = 'Unavailable',
  size = 186,
  strokeWidth = 14,
  accentColor = '#087347',
}: TargetProgressRingProps) {
  const metrics = progressRingMetrics(points, goal, completed);
  const [reduceMotion, setReduceMotion] = useState(false);
  const progressAnim = useRef(new Animated.Value(metrics.arcPercent)).current;

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then(enabled => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', enabled => {
      setReduceMotion(Boolean(enabled));
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (!metrics.hasAuthoritativeProgress || !metrics.shouldAnimate || reduceMotion) {
      progressAnim.setValue(metrics.arcPercent);
      return;
    }
    progressAnim.setValue(0);
    const anim = Animated.timing(progressAnim, {
      toValue: metrics.arcPercent,
      duration: 520,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    anim.start();
    return () => anim.stop();
  }, [metrics.arcPercent, metrics.hasAuthoritativeProgress, metrics.shouldAnimate, progressAnim, reduceMotion]);

  const radius = (size - strokeWidth) / 2;
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;
  const staticOffset = circumference - (circumference * metrics.arcPercent) / 100;

  const animatedOffset = progressAnim.interpolate({
    inputRange: [0, 100],
    outputRange: [circumference, 0],
    extrapolate: 'clamp',
  });

  const ringColor = metrics.isOverTarget
    ? '#0F8A54'
    : metrics.isTargetReached
      ? '#087347'
      : accentColor;

  const percentText = metrics.rawPercent != null
    ? `${Number.isInteger(metrics.rawPercent) ? metrics.rawPercent : metrics.rawPercent.toFixed(1)}%`
    : null;

  return (
    <View
      style={styles.container}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`${statusLabel}. ${completedLabel} / ${targetLabel}`}
      accessibilityValue={{
        text: percentText ?? unavailableLabel,
        min: 0,
        max: 100,
        now: metrics.hasAuthoritativeProgress ? Math.round(metrics.arcPercent) : undefined,
      }}
    >
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size} style={styles.svg}>
          <Circle
            cx={center}
            cy={center}
            r={radius}
            stroke={metrics.hasAuthoritativeProgress ? '#DCE9E0' : '#E7EDE9'}
            strokeWidth={strokeWidth}
            strokeDasharray={metrics.hasAuthoritativeProgress ? undefined : '6 6'}
            fill="none"
          />
          {metrics.hasAuthoritativeProgress && metrics.arcPercent > 0 && (
            <AnimatedCircle
              cx={center}
              cy={center}
              r={radius}
              stroke={ringColor}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={`${circumference} ${circumference}`}
              strokeDashoffset={reduceMotion ? staticOffset : (animatedOffset as unknown as number)}
              transform={`rotate(-90 ${center} ${center})`}
              fill="none"
            />
          )}
        </Svg>

        <View style={[styles.centerContent, { width: size - strokeWidth * 2 - 16 }]}>
          {metrics.hasAuthoritativeProgress && percentText ? (
            <>
              {metrics.isOverTarget && (
                <View style={styles.overBadge}>
                  <Ionicons name="sparkles" size={11} color="#065F46" />
                  <Text style={styles.overBadgeText} numberOfLines={1}>{overTargetLabel}</Text>
                </View>
              )}
              <Text style={styles.percentText} numberOfLines={1} adjustsFontSizeToFit>
                {percentText}
              </Text>
              <Text style={styles.hoursRatio} numberOfLines={1} adjustsFontSizeToFit>
                {completedLabel} / {targetLabel}
              </Text>
            </>
          ) : metrics.isZeroTarget ? (
            <>
              <View style={styles.neutralIcon}>
                <Ionicons name="calendar-clear-outline" size={24} color="#075331" />
              </View>
              <Text style={styles.zeroTargetText} numberOfLines={2}>{targetLabel}</Text>
              <Text style={styles.centerSubText} numberOfLines={2}>{statusLabel}</Text>
            </>
          ) : (
            <>
              <View style={styles.neutralIcon}>
                <Ionicons
                  name={goal != null && goal > 0 ? 'hourglass-outline' : 'alert-circle-outline'}
                  size={24}
                  color="#64748B"
                />
              </View>
              <Text style={styles.unavailableCenterText} numberOfLines={2}>
                {goal != null && goal > 0 ? targetLabel : unavailableLabel}
              </Text>
              <Text style={styles.centerSubText} numberOfLines={2}>{statusLabel}</Text>
            </>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
  },
  svg: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  centerContent: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  overBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  overBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#065F46',
  },
  percentText: {
    fontSize: 32,
    fontWeight: '800',
    color: '#033921',
    fontVariant: ['tabular-nums'],
  },
  hoursRatio: {
    fontSize: 13,
    fontWeight: '600',
    color: '#37584A',
    textAlign: 'center',
  },
  neutralIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#EDF6EE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  zeroTargetText: {
    fontSize: 17,
    fontWeight: '700',
    color: '#033921',
    textAlign: 'center',
  },
  unavailableCenterText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#334155',
    textAlign: 'center',
  },
  centerSubText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#526B5D',
    textAlign: 'center',
  },
});
