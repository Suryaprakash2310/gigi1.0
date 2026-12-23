import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import * as Location from 'expo-location';

import { AuthContext } from '@/context/AuthContext';
import { ProfileContext } from '@/context/ProfileContext';
import { IncomingBooking, useProviderBooking } from '@/context/ProviderBookingContext';
import { isLegacyOfferOpen, offerResponsePayload, respondToSoloOffer } from '@/api/soloBooking';
import apiClient from '@/api/client';
import { socket } from '@/socket/socket';
import { stopBookingSound } from '@/utils/BookingSoundManager';
import { UserRole } from '@/utils/enums/CommonEnum';
import { Coordinates, parseCoordinates, reverseGeocodeCoordinates } from '@/utils/location';
import {
  formatBookingHours,
  formatBookingTimeSlot,
  resolveBookingDistance,
  resolveServicerName,
} from '@/utils/bookingRequestDetails';

interface TeamMember {
  _id: string;
  fullname: string;
}

export const BookingRequestModal: React.FC = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { userRole, userToken } = useContext(AuthContext);
  const { profile } = useContext(ProfileContext);
  const {
    clientRequests,
    workingMode,
    activeBookingId,
    setActiveBookingId,
    removeBookingRequest,
    refreshBookingRecovery,
  } = useProviderBooking();

  const isSolo = userRole === UserRole.SINGLE_EMPLOYEE;
  const isTeam = userRole === UserRole.MULTI_EMPLOYEE;

  const eligibleRequests = useMemo(() => {
    if (!userToken || (!isSolo && !isTeam)) return [];
    if (isSolo && activeBookingId) return [];
    return clientRequests.filter((offer) => workingMode || offer.recovered);
  }, [activeBookingId, clientRequests, isSolo, isTeam, userToken, workingMode]);

  const activeRequest: IncomingBooking | null = eligibleRequests[0] ?? null;

  const [remaining, setRemaining] = useState<number>(0);
  const [expired, setExpired] = useState(false);
  const progressAnim = useRef(new Animated.Value(1)).current;

  const [displayAddress, setDisplayAddress] = useState<string>('');
  const [servicerCoords, setServicerCoords] = useState<Coordinates | null>(null);

  const [offerPending, setOfferPending] = useState(false);
  const pendingOffer = useRef(false);
  const offerOperation = useRef<AbortController | null>(null);
  const currentStateRef = useRef({ clientRequests, workingMode, activeBookingId, userToken });
  currentStateRef.current = { clientRequests, workingMode, activeBookingId, userToken };

  // Team owner assignment state
  const [fetchedMembers, setFetchedMembers] = useState<TeamMember[]>([]);
  const [ownerAvailable, setOwnerAvailable] = useState(true);
  const [leader, setLeader] = useState<string | null>(null);
  const [helpers, setHelpers] = useState<string[]>([]);

  useEffect(() => {
    setOfferPending(false);
    return () => offerOperation.current?.abort();
  }, [userToken]);

  // Fetch servicer coordinates for distance calculation when modal opens
  useEffect(() => {
    if (!activeRequest) return;
    let mounted = true;

    const loadCoords = async () => {
      const profileCoords = parseCoordinates(profile);
      if (profileCoords && mounted) {
        setServicerCoords(profileCoords);
      }

      try {
        const lastKnown = await Location.getLastKnownPositionAsync();
        if (lastKnown?.coords && mounted) {
          setServicerCoords({
            latitude: lastKnown.coords.latitude,
            longitude: lastKnown.coords.longitude,
          });
          return;
        }
        const current = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
        if (current && 'coords' in current && mounted) {
          setServicerCoords({
            latitude: current.coords.latitude,
            longitude: current.coords.longitude,
          });
        }
      } catch {
        // Fallback to profileCoords if GPS is unavailable
      }
    };

    void loadCoords();
    return () => {
      mounted = false;
    };
  }, [activeRequest?.id, profile]);

  // Resolve human-readable address if only coordinates were sent
  useEffect(() => {
    if (!activeRequest) return;
    let mounted = true;
    const addr = activeRequest.address || '';
    setDisplayAddress(addr);

    const resolveAddress = async () => {
      const addrLower = addr.toLowerCase().trim();
      const isGeneric =
        !addr ||
        addrLower === 'current_location' ||
        addrLower === 'current location' ||
        addrLower.startsWith('coordinates:') ||
        /^[-0-9.,\s]+$/.test(addr.trim());

      const coords =
        parseCoordinates(activeRequest) ||
        (addr ? parseCoordinates(addr) : null);

      if (coords && isGeneric) {
        const resolved = await reverseGeocodeCoordinates(coords);
        if (resolved && mounted) {
          setDisplayAddress(resolved);
        }
      }
    };

    void resolveAddress();
    return () => {
      mounted = false;
    };
  }, [activeRequest?.id, activeRequest?.address]);

  // Countdown timer & progress bar
  useEffect(() => {
    if (!activeRequest?.expiresAt) {
      setExpired(false);
      setRemaining(0);
      return;
    }

    setExpired(false);
    const now = Date.now();
    const initialRemaining = Math.max(activeRequest.expiresAt - now, 0);
    setRemaining(Math.ceil(initialRemaining / 1000));

    const createdAtMs = activeRequest.createdAt
      ? new Date(activeRequest.createdAt).getTime()
      : activeRequest.expiresAt - 30000;
    const totalDuration = Math.max(activeRequest.expiresAt - createdAtMs, 30000);
    const initialRatio = Math.max(0, Math.min(1, initialRemaining / totalDuration));

    progressAnim.setValue(initialRatio);
    const anim = Animated.timing(progressAnim, {
      toValue: 0,
      duration: initialRemaining,
      useNativeDriver: false,
    });
    anim.start();

    const interval = setInterval(() => {
      const timeLeft = activeRequest.expiresAt! - Date.now();
      if (timeLeft <= 0) {
        clearInterval(interval);
        setExpired(true);
        setRemaining(0);
      } else {
        setRemaining(Math.ceil(timeLeft / 1000));
      }
    }, 1000);

    return () => {
      clearInterval(interval);
      anim.stop();
    };
  }, [activeRequest?.id, activeRequest?.expiresAt, activeRequest?.offerToken, progressAnim]);

  // Load team members when team owner receives a request
  useEffect(() => {
    if (!isTeam || !activeRequest) return;
    let mounted = true;
    setHelpers([]);
    setLeader(null);

    const loadMembers = async () => {
      try {
        const res = await apiClient.get<{ members: TeamMember[]; ownerAvailable: boolean }>(
          '/multipleemployee/members'
        );
        if (!mounted) return;
        setFetchedMembers(res.data.members || []);
        setOwnerAvailable(res.data.ownerAvailable !== false);
      } catch {
        // Ignore; fallback to profile owner if available
      }
    };

    void loadMembers();
    return () => {
      mounted = false;
    };
  }, [isTeam, activeRequest?.id]);

  const teamMembers: TeamMember[] = useMemo(() => {
    if (!isTeam) return [];
    if (profile) {
      return [
        ...(ownerAvailable
          ? [
              {
                _id: profile._id,
                fullname: profile.fullname || profile.ownerName || profile.name || 'Me (Owner)',
              },
            ]
          : []),
        ...fetchedMembers,
      ];
    }
    return fetchedMembers;
  }, [fetchedMembers, isTeam, ownerAvailable, profile]);

  const employeeCount = activeRequest?.employeeCount || 1;
  const requiredHelpers = Math.max(employeeCount - 1, 0);

  useEffect(() => {
    if (isTeam && !leader && teamMembers.length > 0) {
      setLeader(teamMembers[0]._id);
    }
  }, [isTeam, leader, teamMembers]);

  const toggleHelper = (id: string) => {
    setHelpers((prev) => {
      if (prev.includes(id)) return prev.filter((h) => h !== id);
      if (prev.length >= requiredHelpers) return prev;
      return [...prev, id];
    });
  };

  const navigateToBooking = (bookingId: string) => {
    if (!bookingId) return;
    try {
      navigation.navigate('EmployeeTabs', {
        screen: 'BookingStack',
        params: { screen: 'Booking', params: { bookingId } },
      });
    } catch {
      try {
        navigation.navigate('BookingStack', {
          screen: 'Booking',
          params: { bookingId },
        });
      } catch {
        // Ignore navigation error
      }
    }
  };

  const respondToSoloRequest = async (offer: IncomingBooking, action: 'accept' | 'reject') => {
    if (pendingOffer.current) return;
    const state = currentStateRef.current;
    if ((!offer.recovered && !state.workingMode) || state.activeBookingId) return;
    if (!offer.expiresAt || offer.expiresAt <= Date.now()) {
      removeBookingRequest(offer.id, offer);
      Alert.alert('Offer expired', 'This request is no longer available.');
      return;
    }
    if (!socket.connected) {
      Alert.alert('Connection lost', 'Reconnect before responding to the offer.');
      return;
    }

    const operation = new AbortController();
    offerOperation.current = operation;
    setOfferPending(true);
    let sameOfferOpen = false;
    try {
      const confirmed = await respondToSoloOffer(
        pendingOffer,
        () => {
          socket.volatile.emit(
            action === 'accept' ? 'servicer-accept' : 'servicer-reject',
            offerResponsePayload(offer.id, offer.offerToken)
          );
          if (!offer.recovered) removeBookingRequest(offer.id, offer);
          void stopBookingSound();
        },
        async () => {
          if (currentStateRef.current.userToken !== state.userToken) return false;
          const snapshot = await refreshBookingRecovery();
          sameOfferOpen =
            snapshot?.offer?.id === offer.id && snapshot.offer.offerToken === offer.offerToken;
          if (action === 'accept') return snapshot?.assignment === offer.id;
          if (offer.recovered) {
            return snapshot?.offer !== undefined && !sameOfferOpen;
          }
          return (await isLegacyOfferOpen(offer.id, operation.signal)) === false;
        },
        operation.signal
      );
      if (confirmed || operation.signal.aborted || currentStateRef.current.userToken !== state.userToken) {
        return;
      }
      if (offer.recovered && !sameOfferOpen) removeBookingRequest(offer.id, offer);
      Alert.alert(
        action === 'accept' ? 'Acceptance not confirmed' : 'Rejection not confirmed',
        'Check the latest booking state before responding again.'
      );
    } finally {
      if (offerOperation.current === operation) {
        offerOperation.current = null;
        if (!operation.signal.aborted) setOfferPending(false);
      }
    }
  };

  const handleAccept = async () => {
    if (!activeRequest || expired || offerPending) return;

    if (isSolo) {
      await respondToSoloRequest(activeRequest, 'accept');
      return;
    }

    const targetBookingId = activeRequest.id;
    if (!targetBookingId) return;

    if (isTeam) {
      const activeLeader = leader || (teamMembers.length > 0 ? teamMembers[0]._id : null);
      if (!activeLeader && teamMembers.length > 0) {
        Alert.alert('Select Leader', 'Please select a team leader to accept this request.');
        return;
      }
      if (requiredHelpers > 0 && helpers.length < requiredHelpers) {
        Alert.alert('Select Helpers', `Please select ${requiredHelpers} helper(s) for this booking.`);
        return;
      }

      socket.emit('team-accept', {
        bookingId: targetBookingId,
        teamId: profile?._id || profile?.id,
        leaderEmpId: activeLeader || '',
        helperEmpIds: helpers,
      });
      setActiveBookingId(targetBookingId);
      removeBookingRequest(targetBookingId, activeRequest);
      await stopBookingSound();
      navigateToBooking(targetBookingId);
    }
  };

  const handleReject = async () => {
    if (!activeRequest || offerPending) return;

    if (isSolo) {
      await respondToSoloRequest(activeRequest, 'reject');
      return;
    }

    socket.emit('servicer-reject', { bookingId: activeRequest.id });
    removeBookingRequest(activeRequest.id, activeRequest);
    await stopBookingSound();
  };

  if (!activeRequest) return null;

  const servicerName = resolveServicerName(activeRequest.servicerName, profile);
  const hoursText = formatBookingHours(activeRequest.hours, activeRequest.durationInMinutes);
  const timeSlotText = formatBookingTimeSlot(activeRequest);
  const userName = activeRequest.name || 'Customer';
  const userPhoneNo = activeRequest.phoneNo || 'Not provided';
  const distanceText = resolveBookingDistance(activeRequest, servicerCoords);

  const timerColor = remaining <= 10 ? '#EF4444' : remaining <= 20 ? '#F59E0B' : '#10B981';

  const detailRows = [
    { icon: 'person-circle-outline' as const, label: 'Servicer Name', value: servicerName },
    { icon: 'time-outline' as const, label: 'How Many Hrs', value: hoursText },
    { icon: 'calendar-outline' as const, label: 'Time Slot', value: timeSlotText },
    { icon: 'person-outline' as const, label: 'User Name', value: userName },
    { icon: 'call-outline' as const, label: 'User Phone No', value: userPhoneNo },
    { icon: 'navigate-outline' as const, label: 'Distance', value: distanceText },
  ];

  return (
    <Modal
      visible={!!activeRequest}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <View style={[styles.screen, { paddingTop: insets.top || 16 }]}>
        {/* TOP HEADER */}
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <View style={styles.liveBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.liveBadgeText}>NEW BOOKING REQUEST</Text>
            </View>

            <View
              style={[
                styles.modeBadge,
                activeRequest.isScheduled ? styles.scheduledBadge : styles.instantBadge,
              ]}
            >
              <Ionicons
                name={activeRequest.isScheduled ? 'calendar-outline' : 'flash-outline'}
                size={13}
                color={activeRequest.isScheduled ? '#2563EB' : '#D97706'}
              />
              <Text
                style={[
                  styles.modeBadgeText,
                  { color: activeRequest.isScheduled ? '#2563EB' : '#D97706' },
                ]}
              >
                {activeRequest.isScheduled ? 'Scheduled' : 'Instant'}
              </Text>
            </View>
          </View>

          <View style={styles.serviceBanner}>
            <View style={styles.serviceBannerLeft}>
              <Text style={styles.serviceLabel}>SERVICE</Text>
              <Text style={styles.serviceTitle} numberOfLines={2}>
                {activeRequest.serviceCategoryName || activeRequest.work || 'Service Request'}
              </Text>
            </View>
            {activeRequest.cost != null && (
              <View style={styles.payoutBox}>
                <Text style={styles.payoutLabel}>Payout</Text>
                <Text style={styles.payoutValue}>₹{activeRequest.cost}</Text>
              </View>
            )}
          </View>

          {/* COUNTDOWN TIMER */}
          {activeRequest.expiresAt && !expired ? (
            <View style={styles.timerCard}>
              <View style={styles.timerHeader}>
                <View style={styles.timerHeaderLeft}>
                  <Ionicons name="timer-outline" size={16} color={timerColor} />
                  <Text style={[styles.timerText, { color: timerColor }]}>
                    {remaining}s remaining
                  </Text>
                </View>
                <Text style={styles.timerSubText}>Respond before timeout</Text>
              </View>
              <View style={styles.timerTrack}>
                <Animated.View
                  style={[
                    styles.timerBar,
                    {
                      width: progressAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: ['0%', '100%'],
                      }),
                      backgroundColor: timerColor,
                    },
                  ]}
                />
              </View>
            </View>
          ) : expired ? (
            <View style={styles.expiredCard}>
              <Ionicons name="time" size={16} color="#94A3B8" />
              <Text style={styles.expiredText}>Request has expired</Text>
            </View>
          ) : null}
        </View>

        {/* SCROLLABLE BODY */}
        <ScrollView
          style={styles.body}
          contentContainerStyle={styles.bodyContent}
          showsVerticalScrollIndicator={false}
        >
          {/* BOOKING REQUEST DETAILS */}
          <View style={styles.detailsCard}>
            <Text style={styles.sectionHeading}>Booking Request Details</Text>
            {detailRows.map((row, index) => (
              <View
                key={row.label}
                style={[styles.detailRow, index === detailRows.length - 1 && styles.detailRowLast]}
              >
                <View style={styles.detailLeft}>
                  <View style={styles.detailIconWrap}>
                    <Ionicons name={row.icon} size={18} color="#075331" />
                  </View>
                  <Text style={styles.detailLabel}>{row.label}</Text>
                </View>
                <Text style={styles.detailValue} numberOfLines={2}>
                  {row.value}
                </Text>
              </View>
            ))}
          </View>

          {/* SERVICE LOCATION */}
          {displayAddress ? (
            <View style={styles.addressCard}>
              <Ionicons name="location-sharp" size={20} color="#075331" style={styles.addressIcon} />
              <View style={styles.addressContent}>
                <Text style={styles.addressLabel}>SERVICE LOCATION</Text>
                <Text style={styles.addressText}>{displayAddress}</Text>
              </View>
            </View>
          ) : null}

          {/* TEAM OWNER ASSIGNMENT */}
          {isTeam && teamMembers.length > 0 && (
            <View style={styles.teamCard}>
              <View style={styles.teamHeader}>
                <Ionicons name="person-circle-outline" size={18} color="#0F172A" />
                <Text style={styles.teamTitle}>Assign Team Leader</Text>
              </View>
              <View style={styles.memberList}>
                {teamMembers.map((emp) => {
                  const isSelected = leader === emp._id;
                  return (
                    <TouchableOpacity
                      key={emp._id}
                      activeOpacity={0.7}
                      style={[styles.selectBox, isSelected && styles.leaderSelectedBox]}
                      onPress={() => setLeader(emp._id)}
                    >
                      <Ionicons
                        name={isSelected ? 'radio-button-on' : 'radio-button-off'}
                        size={18}
                        color={isSelected ? '#059669' : '#94A3B8'}
                      />
                      <Text style={[styles.memberText, isSelected && styles.memberTextSelected]}>
                        {emp.fullname}
                      </Text>
                      {isSelected && (
                        <View style={styles.leaderBadge}>
                          <Text style={styles.leaderBadgeText}>Leader</Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>

              {requiredHelpers > 0 && (
                <>
                  <View style={[styles.teamHeader, { marginTop: 14 }]}>
                    <Ionicons name="people-outline" size={18} color="#0F172A" />
                    <Text style={styles.teamTitle}>
                      Select Helpers ({helpers.length}/{requiredHelpers})
                    </Text>
                  </View>
                  <View style={styles.memberList}>
                    {teamMembers.map((emp) => {
                      const isLeader = emp._id === leader;
                      const isSelected = helpers.includes(emp._id);
                      return (
                        <TouchableOpacity
                          key={emp._id}
                          disabled={isLeader}
                          activeOpacity={0.7}
                          style={[
                            styles.selectBox,
                            isSelected && styles.helperSelectedBox,
                            isLeader && styles.leaderDisabledBox,
                          ]}
                          onPress={() => toggleHelper(emp._id)}
                        >
                          <Ionicons
                            name={isSelected ? 'checkbox' : 'square-outline'}
                            size={18}
                            color={
                              isSelected ? '#2563EB' : isLeader ? '#CBD5E1' : '#94A3B8'
                            }
                          />
                          <Text
                            style={[
                              styles.memberText,
                              isSelected && styles.memberTextHelperSelected,
                              isLeader && styles.memberTextDisabled,
                            ]}
                          >
                            {emp.fullname} {isLeader ? '(Leader)' : ''}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}
            </View>
          )}
        </ScrollView>

        {/* STICKY BOTTOM ACTIONS */}
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <TouchableOpacity
            activeOpacity={0.75}
            style={styles.rejectBtn}
            onPress={() => void handleReject()}
            disabled={offerPending}
          >
            <Ionicons name="close-circle-outline" size={20} color="#DC2626" />
            <Text style={styles.rejectBtnText}>Reject</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.85}
            disabled={expired || offerPending}
            style={[styles.acceptBtn, (expired || offerPending) && styles.acceptBtnDisabled]}
            onPress={() => void handleAccept()}
          >
            {offerPending ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <>
                <Ionicons
                  name={expired ? 'lock-closed-outline' : 'checkmark-circle'}
                  size={20}
                  color="#FFFFFF"
                />
                <Text style={styles.acceptBtnText}>
                  {isTeam ? 'Assign & Accept' : 'Accept Booking'}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F5F7F5',
  },
  header: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E9E2',
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EDF6EE',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#C5DEC9',
    gap: 6,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#075331',
  },
  liveBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#033921',
    letterSpacing: 0.5,
  },
  modeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    gap: 4,
  },
  scheduledBadge: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  instantBadge: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  modeBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  serviceBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#EDF6EE',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#D6E8D9',
    marginBottom: 12,
    gap: 12,
  },
  serviceBannerLeft: {
    flex: 1,
  },
  serviceLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#075331',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  serviceTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#033921',
  },
  payoutBox: {
    alignItems: 'flex-end',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#C5DEC9',
  },
  payoutLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#405B4C',
  },
  payoutValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#033921',
  },
  timerCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  timerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  timerHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timerText: {
    fontSize: 13,
    fontWeight: '800',
  },
  timerSubText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  timerTrack: {
    height: 6,
    backgroundColor: '#E2E8F0',
    borderRadius: 3,
    overflow: 'hidden',
  },
  timerBar: {
    height: '100%',
    borderRadius: 3,
  },
  expiredCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  expiredText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    padding: 20,
    gap: 16,
  },
  detailsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E0E9E2',
    ...Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.05,
        shadowRadius: 8,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 12,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 12,
  },
  detailRowLast: {
    borderBottomWidth: 0,
    paddingBottom: 2,
  },
  detailLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  detailIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#EDF6EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  detailValue: {
    flex: 1,
    textAlign: 'right',
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  addressCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  addressIcon: {
    marginTop: 2,
  },
  addressContent: {
    flex: 1,
  },
  addressLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 0.5,
    marginBottom: 3,
  },
  addressText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1E293B',
    lineHeight: 20,
  },
  teamCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  teamHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  teamTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  memberList: {
    gap: 8,
  },
  selectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    gap: 8,
  },
  leaderSelectedBox: {
    borderColor: '#10B981',
    backgroundColor: '#ECFDF5',
  },
  helperSelectedBox: {
    borderColor: '#3B82F6',
    backgroundColor: '#EFF6FF',
  },
  leaderDisabledBox: {
    opacity: 0.5,
  },
  memberText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  memberTextSelected: {
    color: '#065F46',
    fontWeight: '700',
  },
  memberTextHelperSelected: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  memberTextDisabled: {
    color: '#94A3B8',
  },
  leaderBadge: {
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  leaderBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  footer: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 12,
  },
  rejectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6DCDF',
    gap: 6,
  },
  rejectBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#DC2626',
  },
  acceptBtn: {
    flex: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 16,
    backgroundColor: '#1A3C2E',
    gap: 8,
  },
  acceptBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  acceptBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
