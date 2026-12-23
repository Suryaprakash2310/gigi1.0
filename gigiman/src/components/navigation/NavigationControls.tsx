import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

interface NavigationControlsProps {
  mapRotation: number;
  headingUp: boolean;
  followMode: boolean;
  is3D: boolean;
  isSatellite: boolean;
  onCompassPress: () => void;
  onFollowPress: () => void;
  onFitRoutePress: () => void;
  onToggle3D: () => void;
  onToggleLayer: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  bottomOffset?: number;
}

export const NavigationControls: React.FC<NavigationControlsProps> = ({
  mapRotation,
  headingUp,
  followMode,
  is3D,
  isSatellite,
  onCompassPress,
  onFollowPress,
  onFitRoutePress,
  onToggle3D,
  onToggleLayer,
  onZoomIn,
  onZoomOut,
  bottomOffset = 18,
}) => {
  const compassHighlighted = headingUp || Math.abs(mapRotation) > 2;

  return (
    <View style={[styles.floatingControls, { bottom: bottomOffset }]} pointerEvents="box-none">
      <TouchableOpacity
        style={[styles.ctrlBtn, compassHighlighted && styles.ctrlBtnActive]}
        onPress={onCompassPress}
        activeOpacity={0.85}
      >
        <View style={{ transform: [{ rotate: `${mapRotation}deg` }] }}>
          <Ionicons
            name="compass"
            size={22}
            color={compassHighlighted ? '#FFFFFF' : '#DC2626'}
          />
        </View>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.ctrlBtn, is3D && styles.ctrlBtnActive]}
        onPress={onToggle3D}
        activeOpacity={0.85}
      >
        <Text style={[styles.modeText, is3D && { color: '#FFFFFF' }]}>
          {is3D ? '3D' : '2D'}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.ctrlBtn, followMode && styles.ctrlBtnActive]}
        onPress={onFollowPress}
        activeOpacity={0.85}
      >
        <Ionicons name="locate" size={20} color={followMode ? '#FFFFFF' : '#1E293B'} />
      </TouchableOpacity>

      <TouchableOpacity style={styles.ctrlBtn} onPress={onFitRoutePress} activeOpacity={0.85}>
        <Ionicons name="scan-outline" size={20} color="#1E293B" />
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.ctrlBtn, isSatellite && styles.ctrlBtnActive]}
        onPress={onToggleLayer}
        activeOpacity={0.85}
      >
        <Ionicons
          name={isSatellite ? 'earth' : 'layers-outline'}
          size={20}
          color={isSatellite ? '#FFFFFF' : '#1E293B'}
        />
      </TouchableOpacity>

      <View style={styles.zoomGroup}>
        <TouchableOpacity style={styles.zoomBtn} onPress={onZoomIn} activeOpacity={0.7}>
          <Ionicons name="add" size={20} color="#1E293B" />
        </TouchableOpacity>
        <View style={styles.zoomSep} />
        <TouchableOpacity style={styles.zoomBtn} onPress={onZoomOut} activeOpacity={0.7}>
          <Ionicons name="remove" size={20} color="#1E293B" />
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  floatingControls: {
    position: 'absolute',
    right: 14,
    bottom: 18,
    gap: 9,
    alignItems: 'center',
    zIndex: 50,
  },
  ctrlBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
  },
  ctrlBtnActive: { backgroundColor: '#1A73E8' },
  modeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#1E293B',
  },
  zoomGroup: {
    backgroundColor: '#FFFFFF',
    borderRadius: 21,
    overflow: 'hidden',
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
  },
  zoomBtn: { width: 42, height: 38, justifyContent: 'center', alignItems: 'center' },
  zoomSep: { height: 1, backgroundColor: '#E2E8F0', marginHorizontal: 8 },
});
