import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Animated,
  StyleSheet,
  ViewStyle,
  useColorScheme,
} from 'react-native';
import { useDesignTokens } from './tokens';
import { DSButton } from './Button';

export const BottomSheet: React.FC<{
  children: React.ReactNode;
  style?: ViewStyle;
}> = ({ children, style }) => {
  const { colors, radii, spacing, elevation } = useDesignTokens(useColorScheme());
  return (
    <View
      style={[
        styles.sheet,
        {
          backgroundColor: colors.surface,
          borderTopLeftRadius: radii.xl,
          borderTopRightRadius: radii.xl,
          borderColor: colors.border,
          paddingHorizontal: spacing.md,
          paddingTop: spacing.sm + 4,
          paddingBottom: spacing.lg,
        },
        elevation.lg,
        style,
      ]}
    >
      <View style={[styles.handle, { backgroundColor: colors.border }]} />
      {children}
    </View>
  );
};

export const Skeleton: React.FC<{ width?: number | `${number}%`; height?: number; style?: ViewStyle }> = ({
  width = '100%',
  height = 18,
  style,
}) => {
  const { colors, radii } = useDesignTokens(useColorScheme());
  const [opacity] = useState(() => new Animated.Value(0.45));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.9, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={[
        { width, height, backgroundColor: colors.surfaceElevated, borderRadius: radii.sm, opacity },
        style,
      ]}
    />
  );
};

export const EmptyState: React.FC<{
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, message, actionLabel, onAction }) => {
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());
  return (
    <View style={[styles.stateBox, { padding: spacing.lg }]}>
      <Text allowFontScaling style={[typography.h3, { color: colors.text, textAlign: 'center' }]}>
        {title}
      </Text>
      <Text
        allowFontScaling
        style={[typography.bodySmall, { color: colors.textSecondary, textAlign: 'center', marginTop: spacing.xs }]}
      >
        {message}
      </Text>
      {actionLabel && onAction ? (
        <DSButton title={actionLabel} onPress={onAction} style={{ marginTop: spacing.md, minWidth: 160 }} />
      ) : null}
    </View>
  );
};

export const ErrorState: React.FC<{
  title?: string;
  message: string;
  onRetry?: () => void;
}> = ({ title = 'Something went wrong', message, onRetry }) => {
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());
  return (
    <View accessibilityRole="alert" style={[styles.stateBox, { padding: spacing.lg }]}>
      <Text allowFontScaling style={[typography.h3, { color: colors.danger, textAlign: 'center' }]}>
        {title}
      </Text>
      <Text
        allowFontScaling
        style={[typography.bodySmall, { color: colors.textSecondary, textAlign: 'center', marginTop: spacing.xs }]}
      >
        {message}
      </Text>
      {onRetry ? (
        <DSButton
          title="Retry"
          variant="danger"
          onPress={onRetry}
          style={{ marginTop: spacing.md, minWidth: 140 }}
        />
      ) : null}
    </View>
  );
};

export const ConfirmDialog: React.FC<{
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  visible,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}) => {
  const { colors, radii, spacing, typography } = useDesignTokens(useColorScheme());
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={[styles.modalOverlay, { backgroundColor: colors.overlay }]}>
        <View
          style={[
            styles.dialogCard,
            { backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.lg },
          ]}
        >
          <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
            {title}
          </Text>
          <Text
            allowFontScaling
            style={[typography.bodySmall, { color: colors.textSecondary, marginTop: spacing.sm }]}
          >
            {message}
          </Text>
          <View style={[styles.dialogActions, { marginTop: spacing.lg, gap: spacing.sm }]}>
            <DSButton title={cancelLabel} variant="ghost" onPress={onCancel} style={{ flex: 1 }} />
            <DSButton
              title={confirmLabel}
              variant={destructive ? 'danger' : 'primary'}
              onPress={onConfirm}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
};

export interface StepperStep {
  key: string;
  label: string;
}

export const Stepper: React.FC<{ steps: StepperStep[]; currentKey: string }> = ({ steps, currentKey }) => {
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());
  const currentIdx = Math.max(
    0,
    steps.findIndex((s) => s.key === currentKey)
  );

  return (
    <View style={styles.stepperRow} accessibilityRole="progressbar">
      {steps.map((step, idx) => {
        const done = idx <= currentIdx;
        return (
          <View key={step.key} style={styles.stepItem}>
            <View
              style={[
                styles.stepDot,
                {
                  backgroundColor: done ? colors.success : colors.surfaceElevated,
                  borderColor: done ? colors.success : colors.border,
                },
              ]}
            >
              <Text style={{ color: done ? '#FFFFFF' : colors.textMuted, fontSize: 10, fontWeight: '800' }}>
                {idx + 1}
              </Text>
            </View>
            <Text
              allowFontScaling
              numberOfLines={1}
              style={[
                typography.caption,
                {
                  color: done ? colors.text : colors.textMuted,
                  fontWeight: idx === currentIdx ? '800' : '500',
                  marginTop: spacing.xs,
                },
              ]}
            >
              {step.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  sheet: { borderTopWidth: 1 },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 12 },
  stateBox: { alignItems: 'center', justifyContent: 'center' },
  modalOverlay: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  dialogCard: { width: '100%', maxWidth: 380 },
  dialogActions: { flexDirection: 'row' },
  stepperRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  stepItem: { flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  stepDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
