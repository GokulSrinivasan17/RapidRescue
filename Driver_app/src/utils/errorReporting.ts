/**
 * Lightweight global crash & unhandled error reporting hook.
 * Never logs or transmits JWTs, passwords, or PII.
 */

interface ErrorReporterConfig {
  appName: 'Driver_app' | 'Patient_app';
}

let initialized = false;

export function reportError(error: unknown, context?: string): void {
  const err = error instanceof Error ? error : new Error(String(error));
  const safeMessage = err.message || 'Unknown runtime error';
  if (__DEV__) {
    console.warn(`[ErrorReporting${context ? `:${context}` : ''}] ${safeMessage}`);
  }
  // Production Sentry / crash hook point: forward safeMessage & stack when DSN is configured
}

export function initGlobalErrorReporting(config: ErrorReporterConfig): void {
  if (initialized) return;
  initialized = true;

  const globalObj = globalThis as unknown as {
    ErrorUtils?: {
      getGlobalHandler?: () => ((err: unknown, isFatal?: boolean) => void) | undefined;
      setGlobalHandler?: (handler: (err: unknown, isFatal?: boolean) => void) => void;
    };
  };

  const prevHandler = globalObj.ErrorUtils?.getGlobalHandler?.();
  globalObj.ErrorUtils?.setGlobalHandler?.((err: unknown, isFatal?: boolean) => {
    reportError(err, `${config.appName}${isFatal ? ':FATAL' : ''}`);
    if (prevHandler) {
      prevHandler(err, isFatal);
    }
  });
}
