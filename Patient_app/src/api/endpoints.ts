/**
 * RapidRescue API Endpoints
 *
 * Centralized registry of all REST API endpoints.
 * This ensures no hardcoded URL strings appear across screens or services.
 */

export const ENDPOINTS = {
  // Authentication
  AUTH: {
    LOGIN: '/auth/patient/login',
    REGISTER: '/auth/patient/register',
    REFRESH: '/auth/refresh',
    LOGOUT: '/auth/logout',
    PROFILE: '/patients/me',
  },

  // Emergency Lifecycle
  EMERGENCY: {
    CREATE: '/emergencies',
    REQUEST: '/emergencies',
    DETAILS: (id: string) => `/emergencies/${id}`,
    STATUS: (id: string) => `/emergencies/${id}`,
    CANCEL: (id: string) => `/emergencies/${id}/cancel`,
    PHOTO: (id: string, type: 'front' | 'rear') => `/emergencies/${id}/photos/${type}`,
  },

  // Driver & Ambulance Tracking
  TRACKING: {
    AMBULANCE_LOCATION: (id: string) => `/tracking/ambulance/${id}/location`,
    DRIVER_DETAILS: (id: string) => `/tracking/driver/${id}`,
  },

  // System
  SYSTEM: {
    HEALTH: '/health',
  },
} as const;

export default ENDPOINTS;
