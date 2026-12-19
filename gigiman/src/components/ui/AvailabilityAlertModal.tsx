import React from 'react';
import { Dimensions, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { AvailabilityAlertSpec } from '@/api/operationalAvailability.api';

type AvailabilityAlertModalProps = {
  visible: boolean;
  failure: AvailabilityAlertSpec | null;
  onClose: () => void;
  onViewShifts?: () => void;
};

const { width } = Dimensions.get('window');

export default function AvailabilityAlertModal({
  visible,
  failure,
  onClose,
  onViewShifts,
}: AvailabilityAlertModalProps) {
  const { t } = useTranslation('provider');

  if (!visible || !failure) return null;

  const showShifts = failure.showShiftsAction && typeof onViewShifts === 'function';
  const title = t(failure.titleKey);
  const message = t(failure.messageKey);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable
        accessible={false}
        style={styles.backdrop}
        onPress={onClose}
      >
        <Pressable style={[styles.card, { width: Math.min(380, width - 40) }]} onPress={() => {}}>
          <View style={styles.iconWrap}>
            <Ionicons
              name={failure.code === 'UNCERTAIN' ? 'cloud-offline-outline' : 'calendar-outline'}
              size={28}
              color="#9A5B00"
            />
          </View>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>
          <View style={styles.actions}>
            {showShifts && (
              <Pressable
                accessibilityRole="button"
                onPress={onViewShifts}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Ionicons name="time-outline" size={18} color="#FFFFFF" />
                <Text style={styles.primaryText}>{t('viewMyShifts')}</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => [
                showShifts ? styles.secondaryBtn : styles.primaryBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={showShifts ? styles.secondaryText : styles.primaryText}>{t('ok')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 22,
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 8,
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FFF3DD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#033921',
    textAlign: 'center',
  },
  message: {
    fontSize: 15,
    lineHeight: 22,
    color: '#334E40',
    textAlign: 'center',
  },
  actions: {
    width: '100%',
    gap: 10,
    marginTop: 6,
  },
  primaryBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#033921',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  secondaryBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#EDF6EE',
    borderWidth: 1,
    borderColor: '#C5DDD0',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  primaryText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryText: {
    color: '#033921',
    fontSize: 15,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.85,
  },
});
