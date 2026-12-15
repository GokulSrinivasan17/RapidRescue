import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, Linking, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import {
  useDesignTokens,
  DSButton,
  DSCard,
  StatusChip,
  Banner,
} from '@/design-system';

export default function PermissionsOnboardingScreen() {
  const router = useRouter();
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());
  const [locStatus, setLocStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    void Location.getForegroundPermissionsAsync().then(({ status }) => {
      setLocStatus(status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'unknown');
    });
  }, []);

  const handleRequestLocation = async () => {
    setRequesting(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      setLocStatus(status === 'granted' ? 'granted' : 'denied');
    } finally {
      setRequesting(false);
    }
  };

  const handleRequestCamera = async () => {
    setRequesting(true);
    try {
      await requestCamPerm();
    } finally {
      setRequesting(false);
    }
  };

  const camStatus = camPerm?.granted ? 'granted' : camPerm?.canAskAgain === false ? 'denied' : 'unknown';

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}>
        <View style={styles.headerRow}>
          <DSButton
            title="← Back"
            variant="ghost"
            onPress={() => router.back()}
            style={{ minWidth: 88 }}
            accessibilityLabel="Back to home"
          />
          <Text allowFontScaling style={[typography.h2, { color: colors.text, flex: 1, textAlign: 'center' }]}>
            Emergency Permissions
          </Text>
          <View style={{ width: 88 }} />
        </View>

        <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary }]}>
          RapidRescue needs these permissions during an emergency so responders can find you fast.
        </Text>

        <DSCard>
          <View style={styles.cardTop}>
            <Ionicons name="location" size={24} color={colors.primary} />
            <View style={{ flex: 1, marginLeft: spacing.sm }}>
              <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
                Precise GPS Location
              </Text>
              <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2 }]}>
                Sends your exact coordinates to the nearest available ambulance.
              </Text>
            </View>
            <StatusChip
              label={locStatus === 'granted' ? 'READY' : locStatus === 'denied' ? 'DENIED' : 'NEEDED'}
              variant={locStatus === 'granted' ? 'success' : locStatus === 'denied' ? 'danger' : 'warning'}
            />
          </View>
          {locStatus === 'denied' ? (
            <View style={{ marginTop: spacing.sm }}>
              <Banner
                variant="error"
                message="Location permission denied. Open Settings to enable GPS so SOS can dispatch."
                actionLabel="Open Settings"
                onAction={() => void Linking.openSettings()}
              />
            </View>
          ) : locStatus !== 'granted' ? (
            <DSButton
              title="Allow Location Access"
              onPress={handleRequestLocation}
              loading={requesting}
              style={{ marginTop: spacing.md }}
            />
          ) : null}
        </DSCard>

        <DSCard>
          <View style={styles.cardTop}>
            <Ionicons name="camera" size={24} color={colors.info} />
            <View style={{ flex: 1, marginLeft: spacing.sm }}>
              <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
                Emergency Camera
              </Text>
              <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2 }]}>
                Captures front & rear triage photos automatically. If denied, you can still dispatch with GPS only.
              </Text>
            </View>
            <StatusChip
              label={camStatus === 'granted' ? 'READY' : camStatus === 'denied' ? 'OPTIONAL' : 'NEEDED'}
              variant={camStatus === 'granted' ? 'success' : 'info'}
            />
          </View>
          {camStatus === 'denied' ? (
            <View style={{ marginTop: spacing.sm }}>
              <Banner
                variant="info"
                message="Camera denied. SOS will still work using GPS-only dispatch."
                actionLabel="Settings"
                onAction={() => void Linking.openSettings()}
              />
            </View>
          ) : camStatus !== 'granted' ? (
            <DSButton
              title="Allow Camera Access"
              variant="ghost"
              onPress={handleRequestCamera}
              loading={requesting}
              style={{ marginTop: spacing.md }}
            />
          ) : null}
        </DSCard>

        <DSButton
          title="Continue to SOS Home"
          onPress={() => router.replace('/(patient)/home')}
          accessibilityLabel="Continue to SOS Home"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
});
