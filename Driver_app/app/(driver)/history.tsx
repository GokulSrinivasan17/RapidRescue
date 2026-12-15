import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, useColorScheme } from 'react-native';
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
} from '../../src/design-system';
import { driverService } from '../../src/services';

interface DriverTripItem {
  id: string;
  status: string;
  emergencyType?: string | null;
  priority?: string | null;
  pickupAddress?: string | null;
  date?: string | null;
  durationMinutes?: number | null;
  distanceKm?: number | null;
}

export default function DriverTripHistoryScreen() {
  const router = useRouter();
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());

  const [trips, setTrips] = useState<DriverTripItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTrips = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await driverService.getTripHistory();
      setTrips(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load trip history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}>
        <View style={styles.headerRow}>
          <DSButton title="← Back" variant="ghost" onPress={() => router.back()} style={{ minWidth: 84 }} />
          <Text allowFontScaling style={[typography.h2, { color: colors.text }]}>
            Trip History
          </Text>
          <View style={{ width: 84 }} />
        </View>

        {loading ? (
          <DSCard>
            <Skeleton height={20} width="55%" />
            <Skeleton height={16} width="80%" style={{ marginTop: 8 }} />
          </DSCard>
        ) : error ? (
          <ErrorState message={error} onRetry={loadTrips} />
        ) : trips.length === 0 ? (
          <EmptyState
            title="No completed trips yet"
            message="Completed and cancelled emergency dispatches will appear here."
          />
        ) : (
          trips.map((trip) => (
            <DSCard key={trip.id}>
              <View style={styles.rowTop}>
                <Text allowFontScaling style={[typography.h3, { color: colors.text, flex: 1 }]}>
                  {trip.emergencyType || 'MEDICAL EMERGENCY'}
                </Text>
                <StatusChip
                  label={trip.status}
                  variant={trip.status === 'COMPLETED' ? 'success' : 'warning'}
                />
              </View>
              <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 4 }]}>
                {trip.pickupAddress || 'Emergency Dispatch Location'}
              </Text>
              <View style={[styles.metaRow, { marginTop: spacing.sm, gap: spacing.sm }]}>
                {trip.date ? (
                  <Text allowFontScaling style={[typography.caption, { color: colors.textMuted }]}>
                    {new Date(trip.date).toLocaleDateString()}
                  </Text>
                ) : null}
                {typeof trip.durationMinutes === 'number' ? (
                  <Text allowFontScaling style={[typography.caption, { color: colors.textMuted }]}>
                    • {trip.durationMinutes} min
                  </Text>
                ) : null}
                {typeof trip.distanceKm === 'number' ? (
                  <Text allowFontScaling style={[typography.caption, { color: colors.textMuted }]}>
                    • {trip.distanceKm.toFixed(1)} km
                  </Text>
                ) : null}
              </View>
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
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
});
