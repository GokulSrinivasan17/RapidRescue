import React, { useEffect, useState, useCallback } from 'react';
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
} from '@/design-system';
import { patientService, EmergencyHistoryItem } from '@/services/patient.service';

export default function EmergencyHistoryScreen() {
  const router = useRouter();
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());

  const [items, setItems] = useState<EmergencyHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await patientService.getEmergencyHistory();
      setItems(list);
    } catch (e: unknown) {
      setError((e as Error).message || 'Unable to load emergency history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const statusVariant = (status: string) => {
    if (status === 'COMPLETED') return 'success';
    if (status === 'CANCELLED') return 'warning';
    if (status === 'ACCEPTED' || status === 'IN_PROGRESS') return 'info';
    return 'danger';
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}>
        <View style={styles.headerRow}>
          <DSButton title="← Back" variant="ghost" onPress={() => router.back()} style={{ minWidth: 84 }} />
          <Text allowFontScaling style={[typography.h2, { color: colors.text }]}>
            Emergency History
          </Text>
          <View style={{ width: 84 }} />
        </View>

        {loading ? (
          <DSCard>
            <Skeleton height={20} width="50%" />
            <Skeleton height={16} width="85%" style={{ marginTop: 8 }} />
            <Skeleton height={16} width="70%" style={{ marginTop: 6 }} />
          </DSCard>
        ) : error ? (
          <ErrorState message={error} onRetry={load} />
        ) : items.length === 0 ? (
          <EmptyState
            title="No past emergencies"
            message="Your completed or cancelled SOS requests will appear here."
          />
        ) : (
          items.map((item) => (
            <DSCard key={item.id}>
              <View style={styles.rowTop}>
                <Text allowFontScaling style={[typography.h3, { color: colors.text, flex: 1 }]}>
                  {item.emergencyType || 'MEDICAL EMERGENCY'}
                </Text>
                <StatusChip label={item.status} variant={statusVariant(item.status)} />
              </View>
              <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 6 }]}>
                {item.pickupAddress || `${item.latitude.toFixed(4)}, ${item.longitude.toFixed(4)}`}
              </Text>
              {item.createdAt ? (
                <Text allowFontScaling style={[typography.caption, { color: colors.textMuted, marginTop: 4 }]}>
                  {new Date(item.createdAt).toLocaleString()}
                </Text>
              ) : null}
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
});
