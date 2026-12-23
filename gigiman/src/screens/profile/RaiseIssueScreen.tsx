import React, { useState, useContext, useMemo, useEffect } from 'react';
import { 
  View, 
  Text, 
  StyleSheet, 
  TouchableOpacity, 
  TextInput, 
  ScrollView, 
  Alert, 
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme/theme';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { EmpProfileStackParamList } from '@/navigation/EmpProfileStack';
import { AuthContext } from '@/context/AuthContext';
import { ProfileContext } from '@/context/ProfileContext';
import { BookingHistoryContext } from '@/context/BookingHistoryContext';
import { TicketAPI } from '@/api/ticket.api';
import { formatBookingId } from '@/utils/booking.utils';

type RaiseIssueRouteProp = RouteProp<EmpProfileStackParamList, 'RaiseIssue'>;

export default function RaiseIssueScreen() {
  const navigation = useNavigation();
  const route = useRoute<RaiseIssueRouteProp>();
  const initialCategory = route.params?.category || '';
  const rawBookingId = route.params?.bookingId || '';
  const bookingNumberParam = (route.params as any)?.bookingNumber;
  const initialDisplayBookingId = bookingNumberParam || (rawBookingId ? formatBookingId(rawBookingId) : '');
  
  const { profile } = useContext(ProfileContext);
  const { bookings, loading: bookingsLoading, refresh: refreshBookings } = useContext(BookingHistoryContext);

  const [selectedBookingId, setSelectedBookingId] = useState<string>(rawBookingId);
  const [selectedBookingCode, setSelectedBookingCode] = useState<string>(initialDisplayBookingId);
  const [category, setCategory] = useState<string>(initialCategory);
  const [description, setDescription] = useState('');
  const [supportMode, setSupportMode] = useState<'Chat' | 'Call' | 'Ticket'>('Chat');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!bookings || bookings.length === 0) {
      refreshBookings();
    }
  }, []);

  const completedBookings = useMemo(() => {
    return (bookings || []).filter(
      (b) => typeof b.status === 'string' && b.status.toLowerCase() === 'completed'
    );
  }, [bookings]);

  const issueCategories = [
    'Customer not available',
    'Payment issue',
    'Wrong booking',
    'App issue',
    'Safety issue',
    'Other'
  ];

  const categoryMapper: Record<string, string> = {
    'Customer not available': 'Complaint',
    'Payment issue': 'Payment Issue',
    'Wrong booking': 'Complaint',
    'App issue': 'Technical Issue',
    'Safety issue': 'Complaint',
    'Other': 'Query'
  };

  const getPriority = (cat: string) => {
    if (cat === 'Safety issue') return 'HIGH';
    if (cat === 'Payment issue') return 'MEDIUM';
    return 'LOW';
  };

  const handleSubmit = async () => {
    if (!category) {
      Alert.alert('Missing Field', 'Please select an issue category.');
      return;
    }

    setLoading(true);

    try {
      const issueMessage = description 
        ? (selectedBookingCode ? `${description}\n[Booking ID: ${selectedBookingCode}]` : description)
        : (selectedBookingCode ? `Issue: ${category} [Booking ID: ${selectedBookingCode}]` : `Issue: ${category}`);

      const payload: any = {
        message: issueMessage,
        category: categoryMapper[category] || 'Complaint',
        supportType: supportMode,
        bookingId: selectedBookingId || "",
        bookingNumber: selectedBookingCode || undefined,
        priority: getPriority(category).charAt(0) + getPriority(category).slice(1).toLowerCase(), // Convert to Title Case to match model if needed
      };

      const res = await TicketAPI.createTicket(payload);
      
      if (res.success) {
        Alert.alert(
          'Complaint Submitted', 
          'Support team will reach out to you shortly.',
          [{ text: 'OK', onPress: () => navigation.goBack() }]
        );
      }
    } catch (error) {
      console.error(error);
      Alert.alert('Error', 'Failed to submit complaint. Please try again or use phone support.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView 
      style={{ flex: 1 }} 
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Raise Issue</Text>
          <View style={{ width: 24 }} />
        </View>

        <ScrollView style={styles.content} contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
          {selectedBookingCode ? (
            <View style={styles.contextCard}>
              <Ionicons name="information-circle" size={20} color={theme.colors.primary} />
              <Text style={styles.contextText}>Reporting issue for Booking ID: {selectedBookingCode}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>Select Completed Booking</Text>
          {bookingsLoading && completedBookings.length === 0 ? (
            <ActivityIndicator size="small" color={theme.colors.primary} style={{ marginBottom: 16, alignSelf: 'flex-start' }} />
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.bookingListContainer}
              style={{ marginBottom: 20 }}
            >
              <TouchableOpacity
                style={[
                  styles.bookingCard,
                  !selectedBookingId && styles.bookingCardSelected,
                ]}
                onPress={() => {
                  setSelectedBookingId('');
                  setSelectedBookingCode('');
                }}
              >
                <Text style={[styles.bookingCodeText, !selectedBookingId && styles.bookingCodeTextSelected]}>
                  General Issue
                </Text>
                <Text style={styles.bookingSubText}>Not tied to a booking</Text>
              </TouchableOpacity>

              {completedBookings.map((booking) => {
                const code = booking.bookingCode || formatBookingId(booking._id);
                const isSelected = selectedBookingId === booking._id;
                const serviceLabel = booking.serviceName || booking.serviceCategoryName || 'Completed Service';
                const dateLabel = booking.createdAt
                  ? new Date(booking.createdAt).toLocaleDateString()
                  : '';

                return (
                  <TouchableOpacity
                    key={booking._id}
                    style={[
                      styles.bookingCard,
                      isSelected && styles.bookingCardSelected,
                    ]}
                    onPress={() => {
                      setSelectedBookingId(booking._id);
                      setSelectedBookingCode(code);
                    }}
                  >
                    <Text style={[styles.bookingCodeText, isSelected && styles.bookingCodeTextSelected]}>
                      {code}
                    </Text>
                    <Text style={styles.bookingSubText} numberOfLines={1}>
                      {serviceLabel}
                    </Text>
                    {dateLabel ? (
                      <Text style={styles.bookingDateText}>{dateLabel}</Text>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          <Text style={styles.label}>Select Category <Text style={styles.required}>*</Text></Text>
          <View style={styles.chipContainer}>
            {issueCategories.map((item) => (
              <TouchableOpacity
                key={item}
                style={[
                  styles.chip,
                  category === item && styles.chipSelected
                ]}
                onPress={() => setCategory(item)}
              >
                <Text style={[
                  styles.chipText,
                  category === item && styles.chipTextSelected
                ]}>
                  {item}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[styles.label, { marginTop: 24 }]}>Description (Optional)</Text>
          <TextInput
            style={styles.textInput}
            placeholder="Type extra details here..."
            placeholderTextColor="#aaa"
            multiline
            numberOfLines={5}
            textAlignVertical="top"
            value={description}
            onChangeText={setDescription}
          />

          <Text style={[styles.label, { marginTop: 24 }]}>Support Method <Text style={styles.required}>*</Text></Text>
          <View style={styles.supportMethodContainer}>
            {[
              { id: 'Chat', icon: 'chatbubbles-outline', label: 'Chat' },
              { id: 'Call', icon: 'call-outline', label: 'Call' },
              { id: 'Ticket', icon: 'document-text-outline', label: 'Ticket' },
            ].map((item) => (
              <TouchableOpacity
                key={item.id}
                style={[
                  styles.methodCard,
                  supportMode === item.id && styles.methodCardSelected
                ]}
                onPress={() => setSupportMode(item.id as any)}
              >
                <Ionicons 
                  name={item.icon as any} 
                  size={24} 
                  color={supportMode === item.id ? theme.colors.primary : '#666'} 
                />
                <Text style={[
                  styles.methodText,
                  supportMode === item.id && styles.methodTextSelected
                ]}>
                  {item.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <TouchableOpacity 
            style={[styles.submitBtn, loading || !category ? styles.submitBtnDisabled : null]}
            onPress={handleSubmit}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.submitBtnText}>Submit Complaint</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fafafa',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 50,
    paddingBottom: 20,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
  },
  backBtn: {
    padding: 8,
    marginLeft: -8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text,
  },
  content: {
    flex: 1,
    padding: 20,
  },
  contextCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F4FD',
    padding: 12,
    borderRadius: 8,
    marginBottom: 20,
  },
  contextText: {
    marginLeft: 8,
    fontSize: 14,
    color: '#0D47A1',
    fontWeight: '500',
  },
  label: {
    fontSize: 15,
    fontWeight: '600',
    color: '#333',
    marginBottom: 12,
  },
  required: {
    color: 'red',
  },
  chipContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  chip: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: '#eee',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  chipSelected: {
    backgroundColor: theme.colors.primary + '1A', // Optional transparency
    borderColor: theme.colors.primary,
  },
  chipText: {
    fontSize: 14,
    color: '#555',
    fontWeight: '500',
  },
  chipTextSelected: {
    color: theme.colors.primary,
    fontWeight: '600',
  },
  textInput: {
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    padding: 16,
    fontSize: 15,
    color: '#333',
    minHeight: 120,
  },
  submitBtn: {
    backgroundColor: theme.colors.primary,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 40,
    shadowColor: theme.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  submitBtnDisabled: {
    backgroundColor: '#b0bec5',
    shadowOpacity: 0,
    elevation: 0,
  },
  submitBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  supportMethodContainer: {
    flexDirection: 'row',
    gap: 12,
  },
  methodCard: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  methodCardSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primary + '08',
  },
  methodText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#666',
  },
  methodTextSelected: {
    color: theme.colors.primary,
  },
  bookingListContainer: {
    gap: 10,
    paddingRight: 8,
  },
  bookingCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    paddingVertical: 10,
    paddingHorizontal: 14,
    minWidth: 140,
    maxWidth: 185,
  },
  bookingCardSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primary + '12',
  },
  bookingCodeText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#222',
    marginBottom: 2,
  },
  bookingCodeTextSelected: {
    color: theme.colors.primary,
  },
  bookingSubText: {
    fontSize: 12,
    color: '#666',
  },
  bookingDateText: {
    fontSize: 11,
    color: '#999',
    marginTop: 2,
  },
});
