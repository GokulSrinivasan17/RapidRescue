import { Platform } from 'react-native';
import Constants from 'expo-constants';

export type AppEnvironment = 'development' | 'staging' | 'production';

export interface EnvironmentConfig {
  env: AppEnvironment;
  isDevelopment: boolean;
  isProduction: boolean;
  apiBaseUrl: string;
  wsBaseUrl: string;
  apiTimeoutMs: number;
  enableMocks: boolean;
}

const rawEnv = (process.env.EXPO_PUBLIC_APP_ENV ?? 'development') as AppEnvironment;

/**
 * Resolves the backend host dynamically.
 * Priority:
 * 1. Explicit EXPO_PUBLIC_API_BASE_URL (if provided and valid)
 * 2. Metro Bundler host IP from expo-constants (dynamically detects Mac LAN IP on real devices)
 * 3. Fallback to Mac Wi-Fi LAN IP (10.67.194.64) or localhost
 */
export function getBackendHost(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (envUrl && envUrl.trim()) {
    try {
      const parsed = new URL(envUrl.trim());
      return parsed.host;
    } catch {}
  }

  // Extract host IP from Expo bundler connection
  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants.expoGoConfig as any)?.debuggerHost ||
    Constants.manifest2?.extra?.expoClient?.hostUri ||
    (Constants.manifest as any)?.debuggerHost;

  if (hostUri) {
    const hostIp = hostUri.split(':')[0];
    if (hostIp && hostIp !== 'localhost' && hostIp !== '127.0.0.1' && hostIp !== '10.0.2.2') {
      return `${hostIp}:8000`;
    }
  }

  return '10.67.194.64:8000';
}

const resolvedHost = getBackendHost();

export const Config: EnvironmentConfig = {
  env: rawEnv,
  isDevelopment: rawEnv === 'development',
  isProduction: rawEnv === 'production',
  apiBaseUrl:
    process.env.EXPO_PUBLIC_API_BASE_URL
      ? process.env.EXPO_PUBLIC_API_BASE_URL
      : `http://${resolvedHost}/api/v1`,
  wsBaseUrl:
    process.env.EXPO_PUBLIC_WS_BASE_URL
      ? process.env.EXPO_PUBLIC_WS_BASE_URL
      : `ws://${resolvedHost}/ws`,
  apiTimeoutMs: Number(process.env.EXPO_PUBLIC_API_TIMEOUT_MS) || 15000,
  enableMocks: process.env.EXPO_PUBLIC_ENABLE_MOCKS === 'true',
};

export default Config;
