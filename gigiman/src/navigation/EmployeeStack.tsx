import React, { useContext, useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { EmpDashboard } from '../screens/EmpDashboard';
import EmpBookingStack, { BookingStackParamList } from './EmpBookingStack';
import EmpProfileStack from './EmpProfileStack';
import ShiftEntryScreen from '../screens/profile/MyShiftsScreen';
import SalaryScreen from '../screens/profile/SalaryScreen';
import { SalarySession } from '@/context/SalarySession';
import { useReducedMotion } from '@/hooks/useReducedMotion';

export type AppStackParamList = {
  Home: undefined;
  ShiftTab: undefined;
  TargetsTab: undefined;
  BookingStack: {
    screen: keyof BookingStackParamList;
    params?: BookingStackParamList[keyof BookingStackParamList];
  };
  Pocket: undefined;
  ProfileTab: { screen?: string; params?: any; initial?: boolean } | undefined;
  CommissionTab: undefined;
};

type CoreTabRoute = 'Home' | 'ShiftTab' | 'TargetsTab' | 'BookingStack' | 'ProfileTab';

function AnimatedTabIcon({
  routeName,
  focused,
  color,
  reducedMotion,
}: {
  routeName: CoreTabRoute;
  focused: boolean;
  color: string;
  reducedMotion: boolean;
}) {
  const scale = useRef(new Animated.Value(focused ? 1.06 : 1)).current;

  useEffect(() => {
    const target = focused ? 1.06 : 1;
    if (reducedMotion) {
      scale.setValue(target);
      return;
    }
    Animated.timing(scale, {
      toValue: target,
      duration: 160,
      useNativeDriver: true,
    }).start();
  }, [focused, reducedMotion, scale]);

  const isTargets = routeName === 'TargetsTab';

  let icon: React.ReactNode;
  if (routeName === 'Home') {
    icon = <Ionicons name={focused ? 'home' : 'home-outline'} size={21} color={color} />;
  } else if (routeName === 'ShiftTab') {
    icon = <Ionicons name={focused ? 'time' : 'time-outline'} size={21} color={color} />;
  } else if (routeName === 'TargetsTab') {
    icon = (
      <MaterialCommunityIcons
        name={focused ? 'bullseye-arrow' : 'bullseye'}
        size={22}
        color={focused ? '#FFFFFF' : '#033921'}
      />
    );
  } else if (routeName === 'BookingStack') {
    icon = <Ionicons name={focused ? 'briefcase' : 'briefcase-outline'} size={21} color={color} />;
  } else {
    icon = <Ionicons name={focused ? 'person' : 'person-outline'} size={21} color={color} />;
  }

  return (
    <Animated.View
      style={[
        styles.iconWrap,
        focused && !isTargets && styles.iconWrapActive,
        isTargets && (focused ? styles.targetWrapActive : styles.targetWrapInactive),
        { transform: [{ scale }] },
      ]}
    >
      {icon}
    </Animated.View>
  );
}

const Tab = createBottomTabNavigator<AppStackParamList>();

export default function AppStack() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('provider');
  const reducedMotion = useReducedMotion();
  const bottomInset = Math.max(insets.bottom, Platform.OS === 'android' ? 8 : 10);

  const tabLabels: Record<CoreTabRoute, string> = {
    Home: t('tabHome'),
    ShiftTab: t('tabShifts'),
    TargetsTab: t('tabTargets'),
    BookingStack: t('tabBookings'),
    ProfileTab: t('tabProfile'),
  };

  const tabs = (
    <Tab.Navigator
      id={undefined}
      backBehavior="initialRoute"
      screenOptions={({ route }) => {
        const routeName = route.name as CoreTabRoute;
        const label = tabLabels[routeName] ?? route.name;
        return {
          headerShown: false,
          tabBarShowLabel: true,
          tabBarActiveTintColor: '#033921',
          tabBarInactiveTintColor: '#5B7164',
          tabBarAccessibilityLabel: label,
          tabBarItemStyle: styles.tabItem,
          tabBarStyle: {
            backgroundColor: '#FFFFFF',
            borderTopWidth: 1,
            borderTopColor: '#DCE8DF',
            elevation: 8,
            height: 64 + bottomInset,
            paddingTop: 6,
            paddingBottom: bottomInset,
            paddingHorizontal: 4,
          },
          tabBarLabel: ({ focused, color }) => (
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.25}
              style={[styles.label, { color: focused ? '#033921' : color }, focused && styles.labelFocused]}
            >
              {label}
            </Text>
          ),
          tabBarIcon: ({ focused, color }) => (
            <AnimatedTabIcon
              routeName={routeName}
              focused={focused}
              color={color}
              reducedMotion={reducedMotion}
            />
          ),
        };
      }}
    >
      <Tab.Screen name="Home" component={EmpDashboard} />
      <Tab.Screen name="ShiftTab" component={ShiftEntryScreen} />
      <Tab.Screen name="TargetsTab" component={SalaryScreen} />
      <Tab.Screen
        name="BookingStack"
        component={EmpBookingStack}
        listeners={({ navigation }) => ({
          tabPress: () => {
            navigation.navigate('BookingStack', {
              screen: 'Booking',
            });
          },
        })}
      />
      <Tab.Screen
        name="ProfileTab"
        component={EmpProfileStack}
        listeners={({ navigation }) => ({
          tabPress: () => {
            navigation.navigate('ProfileTab', {
              screen: 'Profile',
            });
          },
        })}
      />
    </Tab.Navigator>
  );
  return <SalarySession>{tabs}</SalarySession>;
}

const styles = StyleSheet.create({
  tabItem: {
    flex: 1,
    minHeight: 52,
    paddingHorizontal: 1,
    justifyContent: 'center',
  },
  iconWrap: {
    minWidth: 38,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  iconWrapActive: {
    backgroundColor: '#E7F3EB',
  },
  targetWrapInactive: {
    minWidth: 44,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#EDF6EE',
    borderWidth: 1,
    borderColor: '#C5DDD0',
  },
  targetWrapActive: {
    minWidth: 46,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#033921',
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 2,
    includeFontPadding: false,
  },
  labelFocused: {
    fontWeight: '700',
    color: '#033921',
  },
});
