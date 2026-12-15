import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, Share, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  useDesignTokens,
  DSButton,
  DSCard,
  Banner,
} from '../../src/design-system';
import { adminOperationsService } from '../../src/services/admin/adminOperationsService';

export default function AdminReportsScreen() {
  const router = useRouter();
  const { colors, spacing, radii, typography } = useDesignTokens(useColorScheme());

  const [reportType, setReportType] = useState<'emergencies' | 'drivers'>('emergencies');
  const [format, setFormat] = useState<'csv' | 'pdf'>('csv');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    try {
      const content = await adminOperationsService.fetchReportText({
        type: reportType,
        format,
        from_date: fromDate.trim() || undefined,
        to_date: toDate.trim() || undefined,
      });
      setPreview(content.slice(0, 800));
      await Share.share({
        title: `RapidRescue_${reportType}.${format === 'csv' ? 'csv' : 'html'}`,
        message: content,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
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
            Export Reports
          </Text>
          <View style={{ width: 84 }} />
        </View>

        {error ? <Banner variant="error" message={error} /> : null}

        <DSCard>
          <Text allowFontScaling style={[typography.label, { color: colors.text, marginBottom: 6 }]}>
            Dataset
          </Text>
          <View style={[styles.row, { gap: spacing.sm }]}>
            <DSButton
              title="Emergencies"
              variant={reportType === 'emergencies' ? 'primary' : 'ghost'}
              onPress={() => setReportType('emergencies')}
              style={{ flex: 1 }}
            />
            <DSButton
              title="Drivers"
              variant={reportType === 'drivers' ? 'primary' : 'ghost'}
              onPress={() => setReportType('drivers')}
              style={{ flex: 1 }}
            />
          </View>

          <Text allowFontScaling style={[typography.label, { color: colors.text, marginTop: spacing.md, marginBottom: 6 }]}>
            Format
          </Text>
          <View style={[styles.row, { gap: spacing.sm }]}>
            <DSButton
              title="CSV"
              variant={format === 'csv' ? 'primary' : 'ghost'}
              onPress={() => setFormat('csv')}
              style={{ flex: 1 }}
            />
            <DSButton
              title="PDF / Printable"
              variant={format === 'pdf' ? 'primary' : 'ghost'}
              onPress={() => setFormat('pdf')}
              style={{ flex: 1 }}
            />
          </View>

          <Text allowFontScaling style={[typography.label, { color: colors.text, marginTop: spacing.md, marginBottom: 4 }]}>
            Date Range (Optional ISO: YYYY-MM-DD)
          </Text>
          <TextInput
            value={fromDate}
            onChangeText={setFromDate}
            placeholder="From (e.g. 2026-12-01)"
            placeholderTextColor={colors.textMuted}
            style={inputStyle}
          />
          <TextInput
            value={toDate}
            onChangeText={setToDate}
            placeholder="To (e.g. 2026-12-31)"
            placeholderTextColor={colors.textMuted}
            style={[...inputStyle, { marginTop: spacing.sm }]}
          />

          <DSButton
            title="Generate & Share Report"
            onPress={handleExport}
            loading={exporting}
            style={{ marginTop: spacing.lg }}
          />
        </DSCard>

        {preview ? (
          <DSCard>
            <Text allowFontScaling style={[typography.label, { color: colors.text }]}>Preview</Text>
            <Text allowFontScaling style={[typography.caption, { color: colors.textSecondary, marginTop: 6 }]}>
              {preview}
            </Text>
          </DSCard>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  row: { flexDirection: 'row' },
  input: { borderWidth: 1, fontSize: 16, minHeight: 48 },
});
