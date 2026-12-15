import { Platform, ViewStyle } from 'react-native';

export interface ColorPalette {
  primary: string;
  primaryPressed: string;
  onPrimary: string;
  danger: string;
  dangerSurface: string;
  success: string;
  successSurface: string;
  warning: string;
  warningSurface: string;
  info: string;
  infoSurface: string;
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  overlay: string;
}

export const lightColors: ColorPalette = {
  primary: '#DC2626',
  primaryPressed: '#B91C1C',
  onPrimary: '#FFFFFF',
  danger: '#B91C1C',
  dangerSurface: '#FEE2E2',
  success: '#15803D',
  successSurface: '#DCFCE7',
  warning: '#B45309',
  warningSurface: '#FEF3C7',
  info: '#1D4ED8',
  infoSurface: '#DBEAFE',
  background: '#F8FAFC',
  surface: '#FFFFFF',
  surfaceElevated: '#F1F5F9',
  border: '#CBD5E1',
  text: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#475569',
  overlay: 'rgba(15, 23, 42, 0.55)',
};

export const darkColors: ColorPalette = {
  primary: '#EF4444',
  primaryPressed: '#DC2626',
  onPrimary: '#FFFFFF',
  danger: '#F87171',
  dangerSurface: '#450A0A',
  success: '#4ADE80',
  successSurface: '#052E16',
  warning: '#FBBF24',
  warningSurface: '#451A03',
  info: '#60A5FA',
  infoSurface: '#172554',
  background: '#0B1120',
  surface: '#111827',
  surfaceElevated: '#1E293B',
  border: '#334155',
  text: '#F8FAFC',
  textSecondary: '#CBD5E1',
  textMuted: '#94A3B8',
  overlay: 'rgba(2, 6, 23, 0.75)',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 40,
  xxxl: 48,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  full: 9999,
} as const;

export const typography = {
  display: { fontSize: 32, lineHeight: 38, fontWeight: '800' as const },
  h1: { fontSize: 24, lineHeight: 32, fontWeight: '800' as const },
  h2: { fontSize: 20, lineHeight: 28, fontWeight: '700' as const },
  h3: { fontSize: 17, lineHeight: 24, fontWeight: '700' as const },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  bodySmall: { fontSize: 14, lineHeight: 20, fontWeight: '400' as const },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' as const },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '700' as const },
} as const;

export const elevation: Record<'none' | 'sm' | 'md' | 'lg', ViewStyle> = {
  none: {},
  sm: Platform.select({
    ios: { shadowColor: '#0F172A', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 3 },
    android: { elevation: 2 },
    default: {},
  }) as ViewStyle,
  md: Platform.select({
    ios: { shadowColor: '#0F172A', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.12, shadowRadius: 8 },
    android: { elevation: 4 },
    default: {},
  }) as ViewStyle,
  lg: Platform.select({
    ios: { shadowColor: '#0F172A', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.18, shadowRadius: 16 },
    android: { elevation: 8 },
    default: {},
  }) as ViewStyle,
};

export function useDesignTokens(colorScheme: 'light' | 'dark' | null | undefined) {
  const isDark = colorScheme === 'dark';
  return {
    isDark,
    colors: isDark ? darkColors : lightColors,
    spacing,
    radii,
    typography,
    elevation,
  };
}
