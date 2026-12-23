
import React, { useState, useRef, useEffect, forwardRef, useImperativeHandle } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Keyboard,
  StyleProp,
  ViewStyle,
} from 'react-native';

interface OtpInputProps {
  otpLength?: number;
  onOtpComplete: (otp: string) => void;
  onOtpChange?: (otp: string) => void;
  onFocus?: () => void;
  resendEnabled?: boolean;
  resendTime?: number; // in seconds
  onResend?: () => void;
  dismissOnComplete?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
}

export interface OtpInputRef {
  reset: () => void;
  setValue: (value: string) => void;
  focus: () => void;
}


const OtpInput = forwardRef<OtpInputRef, OtpInputProps>(
  ({
    otpLength = 4,
    onOtpComplete,
    onOtpChange,
    onFocus,
    resendEnabled = true,
    resendTime = 60,
    onResend,
    dismissOnComplete = true,
    containerStyle,
  }, ref
  ) => {
    const [otp, setOtp] = useState<string[]>(Array(otpLength).fill(''));
    const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
    const [timer, setTimer] = useState<number>(resendTime);
    const inputRefs = useRef<(TextInput | null)[]>([]);

    // Reset OTP array when length changes
    useEffect(() => {
      setOtp(Array(otpLength).fill(''));
    }, [otpLength]);

    // Timer countdown
    useEffect(() => {
      if (!resendEnabled) return;
      if (timer === 0) return;
      const interval = setInterval(() => setTimer(prev => prev - 1), 1000);
      return () => clearInterval(interval);
    }, [timer, resendEnabled]);

    // Expose methods to parent
    useImperativeHandle(ref, () => ({
      reset: () => {
        setOtp(Array(otpLength).fill(''));
        onOtpChange?.('');
        inputRefs.current[0]?.focus();
      },
      setValue: (value: string) => {
        const digits = value.replace(/[^0-9]/g, '').split('').slice(0, otpLength);
        const newOtp = Array(otpLength).fill('');
        digits.forEach((d, i) => (newOtp[i] = d));
        setOtp(newOtp);
        onOtpChange?.(newOtp.join(''));
        if (digits.length === otpLength) {
          onOtpComplete(digits.join(''));
        }
      },
      focus: () => {
        inputRefs.current[0]?.focus();
      },
    }));


    // Handle text change for each box
    const handleChange = (text: string, index: number) => {
      const filtered = text.replace(/[^0-9]/g, '');

      // Handle replacing an already-filled box when user types a single new digit
      if (filtered.length === 2 && otp[index]) {
        const nextChar = filtered[0] === otp[index] ? filtered[1] : filtered[0];
        const newOtp = [...otp];
        newOtp[index] = nextChar;
        setOtp(newOtp);
        const combined = newOtp.join('');
        onOtpChange?.(combined);

        if (index < otpLength - 1) {
          inputRefs.current[index + 1]?.focus();
        }
        if (combined.length === otpLength) {
          onOtpComplete(combined);
          if (dismissOnComplete) Keyboard.dismiss();
        }
        return;
      }

      // If pasted multiple digits (paste-to-fill or SMS autofill)
      if (filtered.length > 1) {
        const chars = filtered.split('');
        const newOtp = [...otp];
        for (let i = 0; i < chars.length && i + index < otpLength; i++) {
          newOtp[i + index] = chars[i];
        }
        setOtp(newOtp);
        const combined = newOtp.join('');
        onOtpChange?.(combined);
        if (combined.length === otpLength) {
          onOtpComplete(combined);
          if (dismissOnComplete) Keyboard.dismiss();
        } else {
          inputRefs.current[Math.min(index + chars.length, otpLength - 1)]?.focus();
        }
        return;
      }

      const newOtp = [...otp];
      newOtp[index] = filtered;

      setOtp(newOtp);
      const combined = newOtp.join('');
      onOtpChange?.(combined);

      if (filtered && index < otpLength - 1) {
        inputRefs.current[index + 1]?.focus();
      }

      if (combined.length === otpLength) {
        onOtpComplete(combined);
        if (dismissOnComplete) Keyboard.dismiss();
      }
    };

    // Handle backspace
    const handleKeyPress = (e: any, index: number) => {
      if (e.nativeEvent.key === 'Backspace') {
        if (!otp[index] && index > 0) {
          inputRefs.current[index - 1]?.focus();
          const newOtp = [...otp];
          newOtp[index - 1] = '';
          setOtp(newOtp);
          onOtpChange?.(newOtp.join(''));
        }
      }
    };

    // Handle resend
    const handleResend = () => {
      if (onResend) onResend();
      setTimer(resendTime);
    };

    return (
      <View style={[styles.container, containerStyle]}>
        <View style={styles.otpContainer}>
          {otp.map((digit, index) => {
            const isFocused = focusedIndex === index;
            const isFilled = digit !== '';
            return (
              <TextInput
                key={index}
                ref={(el) => { inputRefs.current[index] = el; }}
                style={[
                  styles.input,
                  isFilled && styles.inputFilled,
                  isFocused && styles.inputFocused,
                ]}
                keyboardType="number-pad"
                maxLength={otpLength}
                value={digit}
                onChangeText={(text) => handleChange(text, index)}
                onKeyPress={(e) => handleKeyPress(e, index)}
                onFocus={() => {
                  setFocusedIndex(index);
                  onFocus?.();
                }}
                onBlur={() => {
                  setFocusedIndex(prev => (prev === index ? null : prev));
                }}
                selectTextOnFocus
                textContentType="oneTimeCode"
                autoComplete="sms-otp"
                cursorColor="#0D9488"
                selectionColor="#0D9488"
                returnKeyType={index === otpLength - 1 ? 'done' : 'next'}
              />
            );
          })}
        </View>

        {resendEnabled && (
          <View style={styles.bottomContainer}>
            <Text style={styles.text}>Didn&apos;t receive code?</Text>
            {timer > 0 ? (
              <Text style={styles.timerText}> Resend 00:{timer < 10 ? `0${timer}` : timer}s</Text>
            ) : (
              <TouchableOpacity onPress={handleResend}>
                <Text style={styles.resendText}> Resend</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  });

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  otpContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginVertical: 14,
    gap: 10,
  },
  input: {
    width: 52,
    height: 58,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '700',
    color: '#0F172A',
  },
  inputFilled: {
    borderColor: '#0F766E',
    backgroundColor: '#FFFFFF',
  },
  inputFocused: {
    borderColor: '#0D9488',
    borderWidth: 2,
    backgroundColor: '#F0FDFA',
    shadowColor: '#0D9488',
    shadowOpacity: 0.18,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 6,
    elevation: 3,
  },
  bottomContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  text: {
    fontSize: 14,
    color: '#333',
  },
  resendText: {
    color: '#E91E63',
    fontWeight: '600',
    fontSize: 14,
  },
  timerText: {
    color: '#666',
    fontSize: 14,
  },
});

export default OtpInput;