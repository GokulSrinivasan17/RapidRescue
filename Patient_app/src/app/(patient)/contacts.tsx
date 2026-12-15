import React, { useEffect, useState, useCallback } from 'react';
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
  ConfirmDialog,
} from '@/design-system';
import { patientService, EmergencyContactItem } from '@/services/patient.service';

export default function EmergencyContactsScreen() {
  const router = useRouter();
  const { colors, spacing, radii, typography } = useDesignTokens(useColorScheme());

  const [contacts, setContacts] = useState<EmergencyContactItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<EmergencyContactItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await patientService.getContacts();
      setContacts(list);
    } catch (e: unknown) {
      setError((e as Error).message || 'Unable to load emergency contacts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const handleAdd = async () => {
    if (!name.trim() || mobileNumber.trim().length < 5) {
      setError('Enter contact name and a valid mobile number.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await patientService.addContact({
        name: name.trim(),
        relationship: relationship.trim(),
        mobileNumber: mobileNumber.trim(),
        notifyOnSos: true,
      });
      setContacts((prev) => [...prev, created]);
      setName('');
      setRelationship('');
      setMobileNumber('');
    } catch (e: unknown) {
      setError((e as Error).message || 'Failed to add contact.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    setDeleteTarget(null);
    try {
      await patientService.deleteContact(targetId);
      setContacts((prev) => prev.filter((c) => c.id !== targetId));
    } catch (e: unknown) {
      setError((e as Error).message || 'Failed to delete contact.');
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
            Emergency Contacts
          </Text>
          <View style={{ width: 84 }} />
        </View>

        <Banner
          variant="info"
          message="Contacts listed here are automatically flagged for notification whenever you trigger SOS."
        />

        {error ? <Banner variant="error" message={error} actionLabel="Retry" onAction={load} /> : null}

        <DSCard>
          <Text allowFontScaling style={[typography.h3, { color: colors.text, marginBottom: spacing.sm }]}>
            Add Contact
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Full name"
            placeholderTextColor={colors.textMuted}
            accessibilityLabel="Contact full name"
            style={inputStyle}
          />
          <TextInput
            value={relationship}
            onChangeText={setRelationship}
            placeholder="Relationship (e.g., Spouse, Parent)"
            placeholderTextColor={colors.textMuted}
            accessibilityLabel="Contact relationship"
            style={[...inputStyle, { marginTop: spacing.sm }]}
          />
          <TextInput
            value={mobileNumber}
            onChangeText={setMobileNumber}
            placeholder="Mobile number"
            keyboardType="phone-pad"
            placeholderTextColor={colors.textMuted}
            accessibilityLabel="Contact mobile number"
            style={[...inputStyle, { marginTop: spacing.sm }]}
          />
          <DSButton title="Add Emergency Contact" onPress={handleAdd} loading={saving} style={{ marginTop: spacing.md }} />
        </DSCard>

        {loading ? (
          <DSCard>
            <Skeleton height={20} width="55%" />
            <Skeleton height={16} width="80%" style={{ marginTop: 8 }} />
          </DSCard>
        ) : error && contacts.length === 0 ? (
          <ErrorState message={error} onRetry={load} />
        ) : contacts.length === 0 ? (
          <EmptyState
            title="No emergency contacts yet"
            message="Add a family member or trusted contact so they are alerted during an SOS."
          />
        ) : (
          contacts.map((c) => (
            <DSCard key={c.id}>
              <View style={styles.contactRow}>
                <View style={{ flex: 1 }}>
                  <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
                    {c.name}
                  </Text>
                  <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary }]}>
                    {c.mobileNumber} {c.relationship ? `• ${c.relationship}` : ''}
                  </Text>
                </View>
                <StatusChip label={c.notifyOnSos ? 'AUTO-SOS' : 'MANUAL'} variant="success" />
              </View>
              <DSButton
                title="Remove"
                variant="ghost"
                onPress={() => setDeleteTarget(c)}
                style={{ marginTop: spacing.sm }}
                accessibilityLabel={`Remove ${c.name}`}
              />
            </DSCard>
          ))
        )}

        <ConfirmDialog
          visible={Boolean(deleteTarget)}
          title="Remove Contact"
          message={`Remove ${deleteTarget?.name || 'this contact'} from automatic SOS notifications?`}
          confirmLabel="Remove"
          destructive
          onConfirm={() => void handleConfirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  input: { borderWidth: 1, fontSize: 16, minHeight: 48 },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
