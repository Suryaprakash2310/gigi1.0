import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

interface TurnInstructionBannerProps {
  currentStep?: any;
  nextStep?: any;
  fallbackTitle?: string;
  onPress?: () => void;
}

export const getTurnBannerIcon = (modifier?: string, type?: string): any => {
  const mod = (modifier || '').toLowerCase();
  const typ = (type || '').toLowerCase();
  if (typ === 'arrive') return 'flag';
  if (mod === 'uturn') return 'refresh';
  if (mod.includes('left')) return 'arrow-back';
  if (mod.includes('right')) return 'arrow-forward';
  return 'arrow-up';
};

export const TurnInstructionBanner: React.FC<TurnInstructionBannerProps> = ({
  currentStep,
  nextStep,
  fallbackTitle = 'Live Route Tracking',
  onPress,
}) => {
  if (!currentStep) {
    return (
      <View style={styles.titlePill}>
        <Ionicons name="navigate" size={18} color="#1A73E8" />
        <Text style={styles.titlePillText}>{fallbackTitle}</Text>
      </View>
    );
  }

  return (
    <TouchableOpacity
      style={styles.navBanner}
      activeOpacity={onPress ? 0.85 : 1}
      onPress={onPress}
      disabled={!onPress}
    >
      <View style={styles.navBannerMain}>
        <View style={styles.navTurnBox}>
          <Ionicons
            name={getTurnBannerIcon(currentStep.modifier, currentStep.type)}
            size={28}
            color="#FFFFFF"
          />
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <Text style={styles.navDist}>
              {currentStep.distanceText || currentStep.distanceFormatted}
            </Text>
            <Text style={styles.navKeyword} numberOfLines={1}>
              {currentStep.keyword}
            </Text>
          </View>
          <Text style={styles.navStreet} numberOfLines={1}>
            {currentStep.streetName ? `onto ${currentStep.streetName}` : currentStep.instruction}
          </Text>
        </View>
      </View>

      {nextStep ? (
        <View style={styles.navNextRow}>
          <Text style={styles.navNextText} numberOfLines={1}>
            Then {nextStep.keyword} {nextStep.streetName ? `onto ${nextStep.streetName}` : ''}
          </Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  titlePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 24,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
  },
  titlePillText: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  navBanner: {
    flex: 1,
    backgroundColor: '#0F5132',
    borderRadius: 18,
    padding: 14,
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  navBannerMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  navTurnBox: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#198754',
    justifyContent: 'center',
    alignItems: 'center',
  },
  navDist: { fontSize: 20, fontWeight: '800', color: '#A7F3D0' },
  navKeyword: { fontSize: 16, fontWeight: '700', color: '#FFFFFF', flexShrink: 1 },
  navStreet: { fontSize: 13, color: '#D1FAE5', marginTop: 2 },
  navNextRow: {
    marginTop: 8,
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.18)',
  },
  navNextText: { fontSize: 12, color: '#E2E8F0', fontWeight: '600' },
});
