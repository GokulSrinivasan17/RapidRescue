import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Animated,
  Vibration,
  Modal,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';
import { useLocation } from '@/hooks/useLocation';
import { emergencyService } from '@/services/emergency.service';
import { locationService } from '@/services/location.service';
import {
  useDesignTokens,
  DSButton,
  StatusChip,
  Banner,
  ConfirmDialog,
} from '@/design-system';

const HOLD_DURATION_MS = 1500;
const CANCEL_COUNTDOWN_SECONDS = 5;

export default function PatientHomeScreen() {
  const router = useRouter();
  const { isAuthenticated, logout } = useAuth();
  const { colors, spacing, radii, typography } = useDesignTokens(useColorScheme());
  const {
    isFetching: isFetchingGps,
    location,
    error: gpsError,
    errorMessage: gpsErrorMessage,
    requestAndCapture: captureGps,
  } = useLocation();

  const [isEmergencyActive, setIsEmergencyActive] = useState(false);
  const [isHolding, setIsHolding] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);

  const [holdAnim] = useState(() => new Animated.Value(0));
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      setIsEmergencyActive(emergencyService.hasActiveEmergency());
      void captureGps();
    });
  }, [captureGps]);

  useEffect(() => {
    if (location) {
      emergencyService.setCachedLocation(location, null);
    }
  }, [location]);

  const clearTimers = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const dispatchEmergencyFlow = useCallback(() => {
    setIsEmergencyActive(true);
    locationService
      .captureCurrentLocation()
      .then((outcome) => {
        if (outcome.success) {
          emergencyService.setCachedLocation(outcome.location, outcome.address);
        }
      })
      .catch(() => {});
    router.push('/(emergency)/camera');
  }, [router]);

  const startCancelCountdown = useCallback(() => {
    Vibration.vibrate([0, 80, 60, 120]);
    setCountdown(CANCEL_COUNTDOWN_SECONDS);
    let remaining = CANCEL_COUNTDOWN_SECONDS;

    countdownTimerRef.current = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearTimers();
        setCountdown(null);
        dispatchEmergencyFlow();
      } else {
        setCountdown(remaining);
      }
    }, 1000);
  }, [clearTimers, dispatchEmergencyFlow]);

  const handlePressIn = () => {
    if (emergencyService.hasActiveEmergency() || isEmergencyActive) {
      router.push('/(emergency)/status');
      return;
    }
    setIsHolding(true);
    Vibration.vibrate(40);
    holdAnim.setValue(0);
    Animated.timing(holdAnim, {
      toValue: 1,
      duration: HOLD_DURATION_MS,
      useNativeDriver: true,
    }).start();

    holdTimerRef.current = setTimeout(() => {
      setIsHolding(false);
      startCancelCountdown();
    }, HOLD_DURATION_MS);
  };

  const handlePressOut = () => {
    if (!isHolding) return;
    setIsHolding(false);
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdAnim.stopAnimation();
    Animated.timing(holdAnim, {
      toValue: 0,
      duration: 150,
      useNativeDriver: true,
    }).start();
  };

  const handleAbortCountdown = () => {
    clearTimers();
    setCountdown(null);
    Vibration.vibrate(30);
  };

  const ringScale = holdAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.24],
  });

  const gpsChipLabel = isFetchingGps
    ? 'ACQUIRING GPS...'
    : location
    ? `GPS LOCKED (±${Math.round(location.accuracy ?? 10)}m)`
    : 'GPS UNAVAILABLE';

  const gpsChipVariant = isFetchingGps ? 'warning' : location ? 'success' : 'danger';

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <View style={[styles.container, { paddingHorizontal: spacing.md, paddingVertical: spacing.sm }]}>
        {/* Top Bar */}
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <View style={[styles.brandBadge, { backgroundColor: colors.primary, borderRadius: radii.sm }]}>
              <Ionicons name="medkit" size={18} color="#FFFFFF" />
            </View>
            <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
              RapidRescue
            </Text>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <TouchableOpacity
              onPress={() => router.push('/(patient)/onboarding')}
              accessibilityRole="button"
              accessibilityLabel="Permissions setup"
              style={styles.iconBtn}
            >
              <Ionicons name="shield-checkmark-outline" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
            {isAuthenticated ? (
              <TouchableOpacity
                onPress={() => setShowSignOutConfirm(true)}
                accessibilityRole="button"
                accessibilityLabel="Sign out"
                style={styles.iconBtn}
              >
                <Ionicons name="log-out-outline" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        {/* GPS Lock & Error Banner */}
        <View style={{ alignItems: 'center', marginTop: spacing.xs }}>
          <StatusChip label={gpsChipLabel} variant={gpsChipVariant} />
        </View>

        {gpsError && !location ? (
          <View style={{ marginTop: spacing.sm }}>
            <Banner
              variant="error"
              message={gpsErrorMessage || 'GPS unavailable. Enable Location to send exact coordinates.'}
              actionLabel="Retry GPS"
              onAction={() => void captureGps()}
            />
          </View>
        ) : null}

        {/* Center One-Handed Hold-to-SOS Control */}
        <View style={styles.centerZone}>
          <View style={styles.ringContainer}>
            <Animated.View
              style={[
                styles.outerRing,
                {
                  borderColor: colors.primary,
                  opacity: isHolding ? 0.55 : 0.18,
                  transform: [{ scale: ringScale }],
                },
              ]}
            />
            <Pressable
              onPressIn={handlePressIn}
              onPressOut={handlePressOut}
              accessibilityRole="button"
              accessibilityLabel={
                isEmergencyActive ? 'View active emergency' : 'Hold for 1.5 seconds to trigger SOS'
              }
              accessibilityHint="Press and hold for 1.5 seconds to request an emergency ambulance"
              style={({ pressed }) => [
                styles.sosButton,
                {
                  backgroundColor: pressed || isHolding ? colors.primaryPressed : colors.primary,
                },
              ]}
            >
              <Ionicons name="medical" size={48} color="#FFFFFF" />
              <Text allowFontScaling style={styles.sosLabel}>
                {isEmergencyActive ? 'ACTIVE' : 'HOLD SOS'}
              </Text>
              <Text allowFontScaling style={styles.sosSubLabel}>
                {isEmergencyActive
                  ? 'Tap to open live map'
                  : isHolding
                  ? 'Keep holding...'
                  : 'Hold 1.5 sec'}
              </Text>
            </Pressable>
          </View>

          <Text
            allowFontScaling
            style={[typography.h3, { color: colors.text, textAlign: 'center', marginTop: spacing.lg }]}
          >
            {isEmergencyActive ? 'Emergency in progress' : 'Need an Ambulance?'}
          </Text>
          <Text
            allowFontScaling
            style={[
              typography.bodySmall,
              { color: colors.textSecondary, textAlign: 'center', marginTop: spacing.xs, maxWidth: 300 },
            ]}
          >
            {isEmergencyActive
              ? 'Tap the button above to track your assigned ambulance.'
              : 'Press and hold for 1.5s. A 5-second cancel countdown lets you abort accidental holds.'}
          </Text>
        </View>

        {/* Bottom One-Handed Quick Navigation */}
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderRadius: radii.lg,
              padding: spacing.xs,
            },
          ]}
        >
          <TouchableOpacity
            style={styles.navItem}
            onPress={() => router.push('/(patient)/profile')}
            accessibilityRole="button"
            accessibilityLabel="Medical profile"
          >
            <Ionicons name="person-circle-outline" size={22} color={colors.text} />
            <Text allowFontScaling style={[typography.caption, { color: colors.text }]}>Profile</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.navItem}
            onPress={() => router.push('/(patient)/contacts')}
            accessibilityRole="button"
            accessibilityLabel="Emergency contacts"
          >
            <Ionicons name="people-outline" size={22} color={colors.text} />
            <Text allowFontScaling style={[typography.caption, { color: colors.text }]}>Contacts</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.navItem}
            onPress={() => router.push('/(patient)/history')}
            accessibilityRole="button"
            accessibilityLabel="Emergency history"
          >
            <Ionicons name="time-outline" size={22} color={colors.text} />
            <Text allowFontScaling style={[typography.caption, { color: colors.text }]}>History</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 5-Second Accidental-Hold Cancel Countdown Modal */}
      <Modal visible={countdown !== null} transparent animationType="fade">
        <View style={[styles.countdownOverlay, { backgroundColor: colors.overlay }]}>
          <View
            style={[
              styles.countdownCard,
              { backgroundColor: colors.surface, borderRadius: radii.xl, padding: spacing.lg },
            ]}
          >
            <Text allowFontScaling style={[typography.h2, { color: colors.primary, textAlign: 'center' }]}>
              Dispatching SOS in {countdown}s
            </Text>
            <Text
              allowFontScaling
              style={[
                typography.bodySmall,
                { color: colors.textSecondary, textAlign: 'center', marginTop: spacing.xs },
              ]}
            >
              Your GPS location and emergency contacts will be alerted automatically.
            </Text>
            <DSButton
              title={`CANCEL SOS (${countdown}s)`}
              variant="danger"
              onPress={handleAbortCountdown}
              style={{ marginTop: spacing.lg }}
              accessibilityLabel="Cancel SOS countdown"
            />
            <DSButton
              title="Send Now"
              variant="ghost"
              onPress={() => {
                clearTimers();
                setCountdown(null);
                dispatchEmergencyFlow();
              }}
              style={{ marginTop: spacing.sm }}
            />
          </View>
        </View>
      </Modal>

      <ConfirmDialog
        visible={showSignOutConfirm}
        title="Sign Out"
        message="Do you wish to sign out of this RapidRescue session?"
        confirmLabel="Sign Out"
        destructive
        onConfirm={async () => {
          setShowSignOutConfirm(false);
          await logout();
        }}
        onCancel={() => setShowSignOutConfirm(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  container: { flex: 1, justifyContent: 'space-between' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandBadge: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  iconBtn: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  centerZone: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  ringContainer: { width: 244, height: 244, alignItems: 'center', justifyContent: 'center' },
  outerRing: {
    position: 'absolute',
    width: 236,
    height: 236,
    borderRadius: 118,
    borderWidth: 6,
  },
  sosButton: {
    width: 210,
    height: 210,
    borderRadius: 105,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 10,
  },
  sosLabel: { color: '#FFFFFF', fontSize: 28, fontWeight: '900', letterSpacing: 1.5, marginTop: 4 },
  sosSubLabel: { color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '700', marginTop: 2 },
  bottomBar: { flexDirection: 'row', borderWidth: 1, justifyContent: 'space-around' },
  navItem: { minHeight: 52, minWidth: 72, alignItems: 'center', justifyContent: 'center', gap: 2 },
  countdownOverlay: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  countdownCard: { width: '100%', maxWidth: 360 },
});
