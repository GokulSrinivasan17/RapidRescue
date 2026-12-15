import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  useDesignTokens,
  DSButton,
  DSCard,
  Skeleton,
  ErrorState,
  Banner,
} from '@/design-system';
import { patientService, PatientProfileData } from '@/services/patient.service';

export default function PatientProfileScreen() {
  const router = useRouter();
  const { colors, spacing, radii, typography } = useDesignTokens(useColorScheme());

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [profile, setProfile] = useState<PatientProfileData | null>(null);

  const [bloodGroup, setBloodGroup] = useState('');
  const [allergies, setAllergies] = useState('');
  const [medicalConditions, setMedicalConditions] = useState('');
  const [address, setAddress] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await patientService.getProfile();
      setProfile(data);
      setBloodGroup(data.bloodGroup || '');
      setAllergies(data.allergies || '');
      setMedicalConditions(data.medicalConditions || '');
      setAddress(data.address || '');
    } catch (e: unknown) {
      setError((e as Error).message || 'Unable to load medical profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSavedBanner(null);
    try {
      const updated = await patientService.updateProfile({
        bloodGroup: bloodGroup.trim(),
        allergies: allergies.trim(),
        medicalConditions: medicalConditions.trim(),
        address: address.trim(),
      });
      setProfile(updated);
      setSavedBanner('Medical profile saved.');
    } catch (e: unknown) {
      setError((e as Error).message || 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = [
    styles.input,
    {
      backgroundColor: colors.surfaceElevated,
      borderColor: colors.border,
      color: colors.text,
      borderRadius: radii.md,
      padding: spacing.sm + 4,
    },
  ];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}>
        <View style={styles.headerRow}>
          <DSButton title="← Back" variant="ghost" onPress={() => router.back()} style={{ minWidth: 84 }} />
          <Text allowFontScaling style={[typography.h2, { color: colors.text }]}>
            Medical Profile
          </Text>
          <View style={{ width: 84 }} />
        </View>

        {savedBanner ? <Banner variant="success" message={savedBanner} /> : null}
        {error && !loading ? <Banner variant="error" message={error} actionLabel="Retry" onAction={load} /> : null}

        {loading ? (
          <DSCard>
            <Skeleton height={22} width="60%" />
            <Skeleton height={44} style={{ marginTop: 12 }} />
            <Skeleton height={44} style={{ marginTop: 12 }} />
            <Skeleton height={80} style={{ marginTop: 12 }} />
          </DSCard>
        ) : error && !profile ? (
          <ErrorState message={error} onRetry={load} />
        ) : (
          <DSCard>
            <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
              {profile?.fullName || 'Patient'}
            </Text>
            <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary, marginBottom: spacing.md }]}>
              {profile?.mobileNumber}
            </Text>

            <Text allowFontScaling style={[typography.label, { color: colors.text, marginBottom: 4 }]}>
              Blood Group (e.g., O+, AB-)
            </Text>
            <TextInput
              value={bloodGroup}
              onChangeText={setBloodGroup}
              placeholder="O+"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Blood group"
              style={inputStyle}
            />

            <Text allowFontScaling style={[typography.label, { color: colors.text, marginTop: spacing.md, marginBottom: 4 }]}>
              Allergies
            </Text>
            <TextInput
              value={allergies}
              onChangeText={setAllergies}
              placeholder="Penicillin, peanuts, latex..."
              placeholderTextColor={colors.textMuted}
              multiline
              accessibilityLabel="Allergies"
              style={[...inputStyle, { minHeight: 68 }]}
            />

            <Text allowFontScaling style={[typography.label, { color: colors.text, marginTop: spacing.md, marginBottom: 4 }]}>
              Medical Conditions
            </Text>
            <TextInput
              value={medicalConditions}
              onChangeText={setMedicalConditions}
              placeholder="Asthma, diabetes, hypertension..."
              placeholderTextColor={colors.textMuted}
              multiline
              accessibilityLabel="Medical conditions"
              style={[...inputStyle, { minHeight: 68 }]}
            />

            <Text allowFontScaling style={[typography.label, { color: colors.text, marginTop: spacing.md, marginBottom: 4 }]}>
              Default Address
            </Text>
            <TextInput
              value={address}
              onChangeText={setAddress}
              placeholder="Home or primary pickup address"
              placeholderTextColor={colors.textMuted}
              multiline
              accessibilityLabel="Default address"
              style={[...inputStyle, { minHeight: 68 }]}
            />

            <DSButton
              title="Save Medical Profile"
              onPress={handleSave}
              loading={saving}
              style={{ marginTop: spacing.lg }}
            />
          </DSCard>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  input: { borderWidth: 1, fontSize: 16, minHeight: 48 },
});
