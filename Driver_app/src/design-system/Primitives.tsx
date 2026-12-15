import React from 'react';
import { View, Text, StyleSheet, ViewStyle, useColorScheme } from 'react-native';
import { useDesignTokens } from './tokens';

export interface DSCardProps {
  children: React.ReactNode;
  style?: ViewStyle;
  elevated?: boolean;
}

export const DSCard: React.FC<DSCardProps> = ({ children, style, elevated = true }) => {
  const { colors, radii, spacing, elevation } = useDesignTokens(useColorScheme());
  return (
    <View
      style={[
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: radii.lg,
          padding: spacing.md,
        },
        elevated ? elevation.sm : elevation.none,
        style,
      ]}
    >
      {children}
    </View>
  );
};

export type StatusChipVariant = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export const StatusChip: React.FC<{ label: string; variant?: StatusChipVariant }> = ({
  label,
  variant = 'neutral',
}) => {
  const { colors, radii, spacing, typography } = useDesignTokens(useColorScheme());

  const palette = {
    success: { bg: colors.successSurface, fg: colors.success },
    warning: { bg: colors.warningSurface, fg: colors.warning },
    danger: { bg: colors.dangerSurface, fg: colors.danger },
    info: { bg: colors.infoSurface, fg: colors.info },
    neutral: { bg: colors.surfaceElevated, fg: colors.textSecondary },
  }[variant];

  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={label}
      style={[
        styles.chip,
        {
          backgroundColor: palette.bg,
          borderRadius: radii.full,
          paddingHorizontal: spacing.sm + 4,
          paddingVertical: spacing.xs,
        },
      ]}
    >
      <Text allowFontScaling style={[typography.caption, { color: palette.fg, fontWeight: '700' }]}>
        {label}
      </Text>
    </View>
  );
};

export const Banner: React.FC<{
  message: string;
  variant?: 'offline' | 'reconnecting' | 'error' | 'success' | 'info';
  actionLabel?: string;
  onAction?: () => void;
}> = ({ message, variant = 'info', actionLabel, onAction }) => {
  const { colors, radii, spacing, typography } = useDesignTokens(useColorScheme());
  const bg =
    variant === 'offline' || variant === 'error'
      ? colors.dangerSurface
      : variant === 'reconnecting'
      ? colors.warningSurface
      : variant === 'success'
      ? colors.successSurface
      : colors.infoSurface;
  const fg =
    variant === 'offline' || variant === 'error'
      ? colors.danger
      : variant === 'reconnecting'
      ? colors.warning
      : variant === 'success'
      ? colors.success
      : colors.info;

  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.banner,
        { backgroundColor: bg, borderColor: fg, borderRadius: radii.md, padding: spacing.sm + 4 },
      ]}
    >
      <Text allowFontScaling style={[typography.bodySmall, { color: fg, fontWeight: '600', flex: 1 }]}>
        {message}
      </Text>
      {actionLabel && onAction ? (
        <Text
          onPress={onAction}
          accessibilityRole="button"
          allowFontScaling
          style={[typography.label, { color: fg, marginLeft: spacing.sm, textDecorationLine: 'underline' }]}
        >
          {actionLabel}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  chip: { alignSelf: 'flex-start' },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    marginBottom: 12,
  },
});
