import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useProviderBooking } from '@/context/ProviderBookingContext';
import { LanguageButton } from '@/components/profile/ServiceProgress';
import { workStatus } from './dashboardState';

export default function AvailabilityCard({ name, open, toggle }: {
  name?: string; open: (id: string) => void; toggle: (value: boolean) => Promise<void>;
}) {
  const { t, i18n } = useTranslation('provider');
  const { activeBookingId, operationalAvailability: op, workingMode } = useProviderBooking();
  const [changing, setChanging] = useState(false);
  const { availability: a, loading, pending, stale, needsReview, mode, message, messageKey } = op;
  const legacy = mode === 'legacy';
  const intent = legacy ? workingMode : a?.onlineIntent === true;
  const status = workStatus(a, legacy, workingMode, !!activeBookingId, changing || pending, loading, stale, needsReview || (legacy && !!message));
  const waiting = changing || loading || pending;
  const disabled = waiting || (!legacy && (!a || needsReview));
  const online = status === 'online';
  const warning = ['unknown', 'outside', 'paused', 'reconnect', 'break'].includes(status);
  const buttonLabel = waiting ? (changing || pending ? 'changing' : 'checking')
    : !legacy && !a ? 'unknown' : intent ? 'off' : 'on';
  const hint = a?.eligibilityReason === 'NO_VALID_ATTENDANCE' && !stale
    ? 'checkNeeded'
    : a?.eligibilityReason === 'NO_CURRENT_RESERVATION' && !stale && !message
      ? 'availOfflineByShift'
      : undefined;
  const displayMessage = messageKey ? t(messageKey) : message;
  return <View style={s.wrap}>
    <View style={s.row}>
      <Text style={s.greeting}>{t('hello')}{name ? ', ' + name : ''}!</Text>
      <LanguageButton />
    </View>
    {activeBookingId && <Pressable accessibilityRole="button" onPress={() => open(activeBookingId)} style={s.booking}>
      <Ionicons name="briefcase" color="#033921" size={26} />
      <View style={{ flex: 1 }}><Text style={s.caption}>{t('active')}</Text>
        <Text style={s.action}>{t('open')}</Text></View>
      <Ionicons name="chevron-forward" color="#033921" size={24} />
    </Pressable>}
    <View style={[s.card, online && { backgroundColor: '#033921' }, warning && { backgroundColor: '#FFF3DD' },
      (status === 'busy' || status === 'offer') && { backgroundColor: '#E3F0FF' }]}>
      <View style={s.row}>
        {waiting ? <ActivityIndicator color="#033921" /> :
          <Ionicons name={online ? 'radio' : warning ? 'alert-circle-outline' : status === 'busy' ? 'briefcase' : 'power'}
            size={26} color={online ? '#ADFFCB' : '#033921'} />}
        <Text accessibilityLiveRegion="polite" style={[s.title, i18n.language === "ta" && { fontSize: 19 }, online && s.light]}>{t(status)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('refresh')} disabled={waiting}
          onPress={() => void op.refresh()} style={s.refresh}>
          <Ionicons name="refresh" size={23} color={online ? 'white' : '#033921'} />
        </Pressable>
      </View>
      {hint && !waiting && !online &&
        <Text style={[s.caption, online && s.light]}>{t(hint)}</Text>}
      {!!displayMessage && <Text accessibilityLiveRegion="polite" style={[s.caption, online && s.light]}>{displayMessage}</Text>}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled, busy: waiting }} disabled={disabled}
        onPress={async () => {
          setChanging(true);
          try { await toggle(!intent); } finally { setChanging(false); }
        }} style={[s.button, online && { backgroundColor: 'white' }, disabled && { backgroundColor: '#53685D' }]}>
        <Text style={[s.action, (!online || disabled) && s.light]}>{t(buttonLabel)}</Text>
      </Pressable>
    </View>
  </View>;
}
const s = StyleSheet.create({
  wrap: { paddingHorizontal: 16, gap: 12, paddingBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  greeting: { flex: 1, fontSize: 21, fontWeight: '600', color: '#033921' },
  booking: { flexDirection: 'row', alignItems: 'center', padding: 18, backgroundColor: '#CDF3DA', gap: 12, borderRadius: 18 },
  card: { paddingHorizontal: 18, paddingBottom: 18, paddingTop: 8, gap: 8, borderRadius: 20, backgroundColor: '#E4EAE6' },
  title: { fontSize: 22, fontWeight: '600', color: '#033921', flex: 1 },
  caption: { fontSize: 16, color: '#334E40' },
  light: { color: 'white' },
  refresh: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  button: { marginTop: 6, minHeight: 52, padding: 12, borderRadius: 14, backgroundColor: '#033921', alignItems: 'center', justifyContent: 'center' },
  action: { fontSize: 17, fontWeight: '600', color: '#033921' },
});
