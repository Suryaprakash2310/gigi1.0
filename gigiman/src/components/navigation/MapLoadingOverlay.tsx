import React from 'react';
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

interface MapLoadingOverlayProps {
  visible: boolean;
  message?: string;
  onRetry?: () => void;
}

export const MapLoadingOverlay: React.FC<MapLoadingOverlayProps> = ({
  visible,
  message = 'Updating route...',
  onRetry,
}) => {
  if (!visible) return null;

  return (
    <View style={styles.pill} pointerEvents="box-none">
      {onRetry ? (
        <TouchableOpacity style={styles.retryRow} onPress={onRetry} activeOpacity={0.85}>
          <Ionicons name="refresh" size={14} color="#FDE047" />
          <Text style={styles.text}>{message} • Retry</Text>
        </TouchableOpacity>
      ) : (
        <View style={styles.retryRow}>
          <ActivityIndicator size="small" color="#FFFFFF" />
          <Text style={styles.text}>{message}</Text>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    top: 112,
    alignSelf: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    zIndex: 60,
    elevation: 6,
  },
  retryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  text: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
});
