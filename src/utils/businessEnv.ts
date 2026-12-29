/**
 * Environment isolation resolver for the Karavali Field Business Suite.
 *
 * Guarantees Preview data, Emulator data, and Live data are NEVER silently mixed.
 * Target Firebase project: `karavali-feild`.
 * Unrelated applet config `kinetic-surface-v4flp` is always hard-blocked.
 */

export type BusinessEnvironmentMode = 'preview' | 'emulator' | 'live_disabled';

export const TARGET_FIREBASE_PROJECT_ID = 'karavali-feild';
export const FORBIDDEN_FIREBASE_PROJECT_ID = 'kinetic-surface-v4flp';
export const DEFAULT_FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';

export interface BusinessEnvInfo {
  mode: BusinessEnvironmentMode;
  projectId: string;
  emulatorHost: string | null;
  writesAllowed: boolean;
  labelKey: 'envPreview' | 'envEmulator' | 'envLiveDisabled';
  reason: string;
}

export class EnvironmentBlockedError extends Error {
  readonly code: 'forbidden_project' | 'live_writes_disabled' | 'invalid_emulator_host';
  constructor(code: EnvironmentBlockedError['code'], message: string) {
    super(message);
    this.name = 'EnvironmentBlockedError';
    this.code = code;
  }
}

export const BIZ_ENV_PREF_KEY = 'karavali_biz_env_mode';

export function isLocalEmulatorHost(host: string): boolean {
  const trimmed = host.trim();
  const match = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})$/.exec(trimmed);
  if (!match) return false;
  const port = Number(match[2]);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function parseEmulatorHost(host: string): { hostname: string; port: number } {
  const trimmed = host.trim();
  const match = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})$/.exec(trimmed);
  if (!match) {
    throw new EnvironmentBlockedError(
      'invalid_emulator_host',
      `Refusing to connect Emulator mode to non-local host "${host}".`,
    );
  }
  const hostname = match[1] === '[::1]' ? '::1' : match[1];
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new EnvironmentBlockedError(
      'invalid_emulator_host',
      `Invalid Firestore Emulator port in "${host}".`,
    );
  }
  return { hostname, port };
}

export function readStoredBusinessEnvChoice(): 'preview' | 'emulator' {
  try {
    if (typeof window === 'undefined') return 'preview';
    const raw = window.localStorage.getItem(BIZ_ENV_PREF_KEY);
    return raw === 'emulator' ? 'emulator' : 'preview';
  } catch {
    return 'preview';
  }
}

export function writeStoredBusinessEnvChoice(mode: 'preview' | 'emulator'): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(BIZ_ENV_PREF_KEY, mode === 'emulator' ? 'emulator' : 'preview');
  } catch {
    // Ignore storage errors; caller still tracks selected mode in memory.
  }
}

export function resolveBusinessEnvironment(options?: {
  useEmulator?: boolean;
  emulatorHost?: string;
  projectId?: string;
  liveWritesApproved?: boolean;
}): BusinessEnvInfo {
  const metaEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>)
      : {};

  const projectId = (options?.projectId ?? metaEnv.VITE_FIREBASE_PROJECT_ID ?? TARGET_FIREBASE_PROJECT_ID).trim();

  if (projectId === FORBIDDEN_FIREBASE_PROJECT_ID) {
    throw new EnvironmentBlockedError(
      'forbidden_project',
      `Refusing to bind Business Suite to forbidden project "${FORBIDDEN_FIREBASE_PROJECT_ID}".`,
    );
  }

  const useEmulator =
    options?.useEmulator ?? String(metaEnv.VITE_USE_FIREBASE_EMULATOR ?? '').toLowerCase() === 'true';

  if (useEmulator) {
    const emulatorHost = (
      options?.emulatorHost ??
      metaEnv.VITE_FIRESTORE_EMULATOR_HOST ??
      DEFAULT_FIRESTORE_EMULATOR_HOST
    ).trim();
    if (!isLocalEmulatorHost(emulatorHost)) {
      throw new EnvironmentBlockedError(
        'invalid_emulator_host',
        `Emulator host "${emulatorHost}" must be local (127.0.0.1, localhost, or [::1] with port).`,
      );
    }
    return {
      mode: 'emulator',
      projectId: projectId.startsWith('demo-') ? projectId : `demo-${TARGET_FIREBASE_PROJECT_ID}`,
      emulatorHost,
      writesAllowed: true,
      labelKey: 'envEmulator',
      reason: `Isolated Firestore Emulator (${emulatorHost})`,
    };
  }

  // While Phase 4.1 & 5.x release gates remain open, live production writes are strictly disabled.
  if (options?.liveWritesApproved === false || metaEnv.VITE_ALLOW_LIVE_BIZ_WRITES === 'true') {
    return {
      mode: 'live_disabled',
      projectId,
      emulatorHost: null,
      writesAllowed: false,
      labelKey: 'envLiveDisabled',
      reason: 'Live production writes remain blocked until release gates pass.',
    };
  }

  return {
    mode: 'preview',
    projectId,
    emulatorHost: null,
    writesAllowed: true,
    labelKey: 'envPreview',
    reason: 'Isolated local browser preview storage (beatadda_preview_biz_*).',
  };
}

export function assertWritesAllowedForEnv(env: BusinessEnvInfo): void {
  if (env.projectId === FORBIDDEN_FIREBASE_PROJECT_ID) {
    throw new EnvironmentBlockedError(
      'forbidden_project',
      `Writes to "${FORBIDDEN_FIREBASE_PROJECT_ID}" are permanently blocked.`,
    );
  }
  if (env.mode === 'emulator') {
    if (!env.emulatorHost || !isLocalEmulatorHost(env.emulatorHost)) {
      throw new EnvironmentBlockedError(
        'invalid_emulator_host',
        `Refusing Emulator write without verified local host.`,
      );
    }
    if (!env.projectId.startsWith('demo-')) {
      throw new EnvironmentBlockedError(
        'forbidden_project',
        `Refusing Emulator write to non-demo project "${env.projectId}".`,
      );
    }
  }
  if (env.mode === 'live_disabled' || !env.writesAllowed) {
    throw new EnvironmentBlockedError(
      'live_writes_disabled',
      `Writes blocked in "${env.mode}" mode: ${env.reason}`,
    );
  }
}

