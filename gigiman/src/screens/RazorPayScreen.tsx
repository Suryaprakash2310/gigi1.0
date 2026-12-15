import React, { useEffect } from "react";
import { View, Text, ActivityIndicator, Alert } from "react-native";
import { WebView } from "react-native-webview";

import { useNavigation, useRoute } from "@react-navigation/native";
import { paymentSuccessApi } from "@/api/payment.api";
import { injectRazorpayData } from "@/utils/razorpayInjector";
import { razorpayHTML } from "@/utils/razorpayTemplate";
import { RZ_KEY_ID, RAZORPAY_ENABLED, PAYMENT_UNAVAILABLE } from "@/utils/constant/razorzay.constant";
import { useProviderBooking } from "@/context/ProviderBookingContext";

export default function RazorpayScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { resetBookingState } = useProviderBooking();

  const { bookingId, amount, orderId } = route.params ?? {};

  useEffect(() => {
    if (!RAZORPAY_ENABLED) {
      Alert.alert("Payment unavailable", PAYMENT_UNAVAILABLE);
      if (navigation.canGoBack()) navigation.goBack();
    }
  }, [navigation]);

  if (!RAZORPAY_ENABLED) {
    return (
      <View style={{ flex: 1, justifyContent: "center" }}>
        <Text>{PAYMENT_UNAVAILABLE}</Text>
      </View>
    );
  }

  const html = injectRazorpayData(
    razorpayHTML,
    RZ_KEY_ID,
    amount,
    orderId
  );


  const onMessage = async (event: any) => {
  const data = JSON.parse(event.nativeEvent.data);

  if (!data.success) {
    Alert.alert("Payment Cancelled");
    navigation.goBack();
    return;
  }

  try {
    await paymentSuccessApi({
      bookingId,
      paymentMethod: "RAZORPAY",
      razorpayOrderId: data.razorpay_order_id,
      razorpayPaymentId: data.razorpay_payment_id,
      razorpaySignature: data.razorpay_signature,
    });

    Alert.alert("Success", "Payment completed");
    resetBookingState?.();
    navigation.replace("BookingCompleted", { bookingId });
  } catch (err: any) {
    Alert.alert("Payment Verification Error", err?.response?.data?.message || "Failed to confirm payment");
  }
};


  return (
    <WebView
      originWhitelist={["*"]}
      source={{ html }}
      javaScriptEnabled
      domStorageEnabled
      onMessage={onMessage}
      startInLoadingState
      renderLoading={() => (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <ActivityIndicator size="large" />
        </View>
      )}
    />

  );
}
