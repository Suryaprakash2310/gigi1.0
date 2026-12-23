import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { openGoogleMaps, parseCoordinates } from '@/utils/location';

interface UserDetailContainerProps {
  name: string;
  serviceCategoryName: string;
  cost: string;
  advancePaid?: string;
  remainingAmount?: string;
  durationInMinutes?: string;
  employeeCount: string;
  address: string;
  coordinates?: any;
  originCoordinates?: any;
  serviceTime?: string;
  bookingNumber?: string;
  bookingStatus?: string;
  onCallPress?: () => void;
  isCalling?: boolean;
}

export const UserDetailContainer = ({
  name,
  serviceCategoryName,
  cost,
  advancePaid,
  remainingAmount,
  durationInMinutes,
  employeeCount,
  address,
  coordinates,
  originCoordinates,
  serviceTime,
  bookingNumber,
  bookingStatus = "Confirmed",
  onCallPress,
  isCalling = false,
}: UserDetailContainerProps) => {

  const openAddressInMap = () => {
    const coords = coordinates ? parseCoordinates(coordinates) : (address ? parseCoordinates(address) : null);
    const origin = originCoordinates ? parseCoordinates(originCoordinates) : null;
    void openGoogleMaps(coords, origin, address).then((opened) => {
      if (!opened) {
        Alert.alert("Location Unavailable", "Customer coordinates are not available for Google Maps.");
      }
    });
  };

  return (
    <View style={styles.sheetCard}>

      {/* Header: Title & Booking Tag */}
      <View style={styles.headerRow}>
        <Text style={styles.titleText}>Booking Details</Text>
        <View style={styles.headerMetaRight}>
          {bookingNumber ? (
            <Text style={styles.bookingNumberText}>{bookingNumber}</Text>
          ) : null}
          <View style={styles.statusBadge}>
            <Text style={styles.statusBadgeText}>{bookingStatus}</Text>
          </View>
        </View>
      </View>

      {/* Customer Information Card */}
      <View style={styles.customerCard}>
        <View style={styles.avatarCircle}>
          <Ionicons name="person" size={24} color="#075331" />
        </View>

        <View style={styles.customerDetails}>
          <Text style={styles.customerName} numberOfLines={1}>{name || "Customer"}</Text>
          <TouchableOpacity
            style={styles.customerSubRow}
            onPress={openAddressInMap}
            activeOpacity={0.7}
          >
            <Ionicons name="location-sharp" size={13} color="#075331" style={{ marginRight: 3, marginTop: 1 }} />
            <Text style={[styles.customerLocationText, { color: '#075331', fontWeight: '500' }]} numberOfLines={1}>
              {address && address !== '-' ? address : 'Customer Location'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.customerActions}>
          <TouchableOpacity
            style={styles.goMapBtn}
            onPress={openAddressInMap}
            activeOpacity={0.8}
          >
            <Ionicons name="navigate" size={16} color="#fff" style={{ marginRight: 4 }} />
            <Text style={styles.goMapBtnText}>Go</Text>
          </TouchableOpacity>

          {onCallPress && (
            <TouchableOpacity
              style={[styles.callCustomerBtn, isCalling && { opacity: 0.6 }]}
              onPress={onCallPress}
              activeOpacity={0.8}
              disabled={isCalling}
            >
              <Ionicons name="call" size={16} color="#fff" style={{ marginRight: 6 }} />
              <Text style={styles.callCustomerBtnText}>
                {isCalling ? "Calling..." : "Call\nCustomer"}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Detail Rows (Clean & Minimalist like Screenshot) */}
      <View style={styles.detailsList}>
        {/* Date & Time */}
        <View style={styles.detailRow}>
          <View style={styles.detailLeft}>
            <Ionicons name="calendar-outline" size={18} color="#64748B" style={styles.detailIcon} />
            <Text style={styles.detailLabel}>Date & Time</Text>
          </View>
          <Text style={styles.detailValue}>{serviceTime || 'Scheduled'}</Text>
        </View>

        {/* Service */}
        <View style={styles.detailRow}>
          <View style={styles.detailLeft}>
            <Ionicons name="briefcase-outline" size={18} color="#64748B" style={styles.detailIcon} />
            <Text style={styles.detailLabel}>Service</Text>
          </View>
          <Text style={styles.detailValue} numberOfLines={2}>{serviceCategoryName}</Text>
        </View>

        {/* Duration */}
        {durationInMinutes ? (
          <View style={styles.detailRow}>
            <View style={styles.detailLeft}>
              <Ionicons name="time-outline" size={18} color="#64748B" style={styles.detailIcon} />
              <Text style={styles.detailLabel}>Duration</Text>
            </View>
            <Text style={styles.detailValue}>{durationInMinutes}</Text>
          </View>
        ) : null}

        {/* Total Cost */}
        <View style={styles.detailRow}>
          <View style={styles.detailLeft}>
            <Ionicons name="cash-outline" size={18} color="#64748B" style={styles.detailIcon} />
            <Text style={styles.detailLabel}>Total Cost</Text>
          </View>
          <Text style={[styles.detailValue, { fontWeight: '700', color: '#0F172A' }]}>{cost}</Text>
        </View>

        {/* Advance / Remaining if applicable */}
        {advancePaid ? (
          <View style={styles.detailRow}>
            <View style={styles.detailLeft}>
              <Ionicons name="checkmark-circle-outline" size={18} color="#10B981" style={styles.detailIcon} />
              <Text style={styles.detailLabel}>Advance Paid</Text>
            </View>
            <Text style={[styles.detailValue, { color: '#059669', fontWeight: '600' }]}>{advancePaid}</Text>
          </View>
        ) : null}

        {remainingAmount ? (
          <View style={styles.detailRow}>
            <View style={styles.detailLeft}>
              <Ionicons name="alert-circle-outline" size={18} color="#EA580C" style={styles.detailIcon} />
              <Text style={styles.detailLabel}>Remaining Amount</Text>
            </View>
            <Text style={[styles.detailValue, { color: '#C2410C', fontWeight: '700' }]}>{remainingAmount}</Text>
          </View>
        ) : null}

        {/* Address Row */}
        <TouchableOpacity
          style={[styles.detailRow, { borderBottomWidth: 0 }]}
          onPress={openAddressInMap}
          activeOpacity={0.7}
        >
          <View style={[styles.detailLeft, { alignSelf: 'flex-start', marginTop: 2 }]}>
            <Ionicons name="location-outline" size={18} color="#075331" style={styles.detailIcon} />
            <Text style={[styles.detailLabel, { color: '#075331' }]}>Address</Text>
          </View>
          <View style={styles.addressRight}>
            <Text style={styles.addressText} numberOfLines={3}>
              {address}
            </Text>
          </View>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  sheetCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 18,
    marginVertical: 8,
    borderWidth: 1,
    borderColor: '#E0E9E2',
  },
  dragHandleContainer: {
    alignItems: 'center',
    marginBottom: 12,
  },
  dragHandle: {
    width: 42,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#CBD5E1',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  titleText: {
    fontSize: 19,
    fontWeight: '700',
    color: '#033921',
    letterSpacing: -0.2,
  },
  headerMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bookingNumberText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  statusBadge: {
    backgroundColor: '#EDF6EE',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#C5DEC9',
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#075331',
  },
  customerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EDF6EE',
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#D6E8D9',
  },
  avatarCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    borderWidth: 1,
    borderColor: '#C5DEC9',
  },
  customerDetails: {
    flex: 1,
  },
  customerName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#033921',
    marginBottom: 3,
  },
  customerSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  customerLocationText: {
    fontSize: 12,
    color: '#405B4C',
    flexShrink: 1,
  },
  customerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  goMapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1A3C2E',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  goMapBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  callCustomerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#075331',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  callCustomerBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 14,
  },
  detailsList: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 8,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
  },
  detailLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  detailIcon: {
    marginRight: 10,
    width: 20,
  },
  detailLabel: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '500',
  },
  detailValue: {
    fontSize: 14,
    color: '#1E293B',
    fontWeight: '600',
    textAlign: 'right',
    maxWidth: '55%',
  },
  addressRight: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'flex-end',
    flex: 1.2,
  },
  addressText: {
    fontSize: 13,
    color: '#1E293B',
    fontWeight: '500',
    textAlign: 'right',
    lineHeight: 18,
  },
});
