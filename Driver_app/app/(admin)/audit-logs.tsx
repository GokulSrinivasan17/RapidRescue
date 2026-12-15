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
import {
  adminOperationsService,
  AdminAuditLogItem,
} from '../../src/services/admin/adminOperationsService';

const FILTERS = ['ALL', 'APPROVE', 'REJECT', 'START_REVIEW'] as const;

export default function AdminAuditLogsScreen() {
  const router = useRouter();
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());

  const [filter, setFilter] = useState<string>('ALL');
  const [logs, setLogs] = useState<AdminAuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await adminOperationsService.listAuditLogs(filter);
      setLogs(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}>
        <View style={styles.headerRow}>
          <DSButton title="← Back" variant="ghost" onPress={() => router.back()} style={{ minWidth: 84 }} />
          <Text allowFontScaling style={[typography.h2, { color: colors.text }]}>
            Audit Logs
          </Text>
          <View style={{ width: 84 }} />
        </View>

        <View style={[styles.filterRow, { gap: spacing.xs }]}>
          {FILTERS.map((f) => (
            <DSButton
              key={f}
              title={f}
              variant={filter === f ? 'primary' : 'ghost'}
              onPress={() => setFilter(f)}
              style={{ flex: 1 }}
            />
          ))}
        </View>

        {loading ? (
          <DSCard>
            <Skeleton height={20} width="60%" />
            <Skeleton height={16} width="80%" style={{ marginTop: 8 }} />
          </DSCard>
        ) : error ? (
          <ErrorState message={error} onRetry={load} />
        ) : logs.length === 0 ? (
          <EmptyState title="No audit logs" message="No admin verification actions match this filter." />
        ) : (
          logs.map((item) => (
            <DSCard key={item.id}>
              <View style={styles.rowTop}>
                <Text allowFontScaling style={[typography.h3, { color: colors.text, flex: 1 }]}>
                  Driver {item.driverId}
                </Text>
                <StatusChip
                  label={item.action}
                  variant={item.action === 'APPROVE' ? 'success' : item.action === 'REJECT' ? 'danger' : 'info'}
                />
              </View>
              <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 4 }]}>
                {item.previousStatus} → {item.newStatus}
              </Text>
              {item.reason ? (
                <Text allowFontScaling style={[typography.bodySmall, { color: colors.danger, marginTop: 4 }]}>
                  Reason: {item.reason}
                </Text>
              ) : null}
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
  filterRow: { flexDirection: 'row' },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
