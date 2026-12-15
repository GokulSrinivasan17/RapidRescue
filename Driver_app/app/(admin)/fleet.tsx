import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  useDesignTokens,
  DSButton,
  DSCard,
  StatusChip,
  Skeleton,
  EmptyState,
  ErrorState,
  Banner,
} from '../../src/design-system';
import {
  adminOperationsService,
  AdminAmbulanceItem,
} from '../../src/services/admin/adminOperationsService';

export default function AdminFleetScreen() {
  const router = useRouter();
  const { colors, spacing, radii, typography } = useDesignTokens(useColorScheme());

  const [fleet, setFleet] = useState<AdminAmbulanceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [regNumber, setRegNumber] = useState('');
  const [ambType, setAmbType] = useState('ALS');
  const [driverId, setDriverId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await adminOperationsService.listAmbulances();
      setFleet(list);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load ambulance fleet.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRegister = async () => {
    if (!regNumber.trim()) {
      setError('Registration number is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await adminOperationsService.createAmbulance({
        registrationNumber: regNumber.trim(),
        ambulanceType: ambType.trim() || 'BLS',
        driverId: driverId.trim() || undefined,
      });
      setFleet((prev) => [created, ...prev]);
      setRegNumber('');
      setDriverId('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to register ambulance.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMaintenance = async (item: AdminAmbulanceItem) => {
    const nextStatus = item.availabilityStatus === 'AVAILABLE' ? 'IN_MAINTENANCE' : 'AVAILABLE';
    try {
      const updated = await adminOperationsService.updateAmbulance(item.id, {
        availabilityStatus: nextStatus,
      });
      setFleet((prev) => prev.map((a) => (a.id === item.id ? updated : a)));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update availability.');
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
            Ambulance Fleet
          </Text>
          <View style={{ width: 84 }} />
        </View>

        {error ? <Banner variant="error" message={error} actionLabel="Retry" onAction={load} /> : null}

        <DSCard>
          <Text allowFontScaling style={[typography.h3, { color: colors.text, marginBottom: spacing.sm }]}>
            Register Ambulance
          </Text>
          <TextInput
            value={regNumber}
            onChangeText={setRegNumber}
            placeholder="Registration Number (e.g. KA-01-EM-108)"
            placeholderTextColor={colors.textMuted}
            style={inputStyle}
          />
          <TextInput
            value={ambType}
            onChangeText={setAmbType}
            placeholder="Type (ALS / BLS / PATIENT_TRANSPORT)"
            placeholderTextColor={colors.textMuted}
            style={[...inputStyle, { marginTop: spacing.sm }]}
          />
          <TextInput
            value={driverId}
            onChangeText={setDriverId}
            placeholder="Assign Driver ID (optional)"
            placeholderTextColor={colors.textMuted}
            style={[...inputStyle, { marginTop: spacing.sm }]}
          />
          <DSButton title="Register Ambulance" onPress={handleRegister} loading={saving} style={{ marginTop: spacing.md }} />
        </DSCard>

        {loading ? (
          <DSCard>
            <Skeleton height={20} width="55%" />
            <Skeleton height={16} width="75%" style={{ marginTop: 8 }} />
          </DSCard>
        ) : error && fleet.length === 0 ? (
          <ErrorState message={error} onRetry={load} />
        ) : fleet.length === 0 ? (
          <EmptyState title="No ambulances registered" message="Register your first ambulance unit above." />
        ) : (
          fleet.map((item) => (
            <DSCard key={item.id}>
              <View style={styles.rowTop}>
                <View style={{ flex: 1 }}>
                  <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
                    {item.registrationNumber}
                  </Text>
                  <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary }]}>
                    {item.ambulanceType} • Driver: {item.driverId || 'Unassigned'}
                  </Text>
                </View>
                <StatusChip
                  label={item.availabilityStatus}
                  variant={item.availabilityStatus === 'AVAILABLE' ? 'success' : 'warning'}
                />
              </View>
              <DSButton
                title={item.availabilityStatus === 'AVAILABLE' ? 'Set In Maintenance' : 'Mark Available'}
                variant="ghost"
                onPress={() => void handleToggleMaintenance(item)}
                style={{ marginTop: spacing.sm }}
              />
            </DSCard>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  input: { borderWidth: 1, fontSize: 16, minHeight: 48 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
