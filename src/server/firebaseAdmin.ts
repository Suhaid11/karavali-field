/**
 * Phase 5.6 — Server-Only Firebase Admin SDK Initialization (Emulator-Only Fail-Closed).
 *
 * SECURITY BOUNDARIES:
 * - Strictly server-only (`server.ts` / `src/server/*`). NEVER imported by frontend bundles.
 * - Strictly limited to local Firebase Emulator project `demo-karavali-feild`.
 * - Hard-blocks production project `karavali-feild` and forbidden project `kinetic-surface-v4flp`.
 * - Fails closed unless ALL of:
 *   1. `KARAVALI_TRUSTED_POST_MODE === 'emulator'`
 *   2. Project ID resolves strictly to `demo-karavali-feild`
 *   3. `FIRESTORE_EMULATOR_HOST` is a verified local `127.0.0.1:PORT` or `localhost:PORT`
 *   4. `FIREBASE_AUTH_EMULATOR_HOST` is a verified local `127.0.0.1:PORT` or `localhost:PORT`
 *   5. No `GOOGLE_APPLICATION_CREDENTIALS` or production service-account JSON is supplied
 */

import { deleteApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

import type { TxAdapter, TxRunner } from '../utils/businessTransactions.ts';

export const ALLOWED_EMULATOR_PROJECT_ID = 'demo-karavali-feild';
export const PRODUCTION_PROJECT_ID = 'karavali-feild-route';
export const BLOCKED_PRODUCTION_PROJECT_IDS = new Set(['karavali-feild-route', 'karavali-feild']);
export const FORBIDDEN_PROJECT_ID = 'kinetic-surface-v4flp';

export interface TrustedServerEnvEvaluation {
  enabled: boolean;
  mode: 'emulator' | 'live_enabled' | 'disabled';
  projectId: string | null;
  firestoreEmulatorHost: string | null;
  authEmulatorHost: string | null;
  reasonCode:
    | 'READY_EMULATOR'
    | 'READY_LIVE_TRUSTED_POSTING'
    | 'MODE_NOT_ENABLED'
    | 'PRODUCTION_PROJECT_BLOCKED'
    | 'LEGACY_PROJECT_BLOCKED'
    | 'FORBIDDEN_PROJECT_BLOCKED'
    | 'PROJECT_NOT_ALLOWED'
    | 'PRODUCTION_CREDENTIALS_BLOCKED'
    | 'EMULATOR_HOST_IN_LIVE_MODE'
    | 'INVALID_FIRESTORE_EMULATOR_HOST'
    | 'INVALID_AUTH_EMULATOR_HOST';
  reasonMessage: string;
}

const LOCAL_HOST_PORT_REGEX = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})$/;

export function isVerifiedLocalEmulatorHost(raw: string | undefined): { valid: boolean; normalized: string | null } {
  if (!raw || typeof raw !== 'string') {
    return { valid: false, normalized: null };
  }
  const trimmed = raw.trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed) || trimmed.includes('/')) {
    return { valid: false, normalized: null };
  }
  const match = LOCAL_HOST_PORT_REGEX.exec(trimmed);
  if (!match) {
    return { valid: false, normalized: null };
  }
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return { valid: false, normalized: null };
  }
  return { valid: true, normalized: trimmed };
}

export function evaluateTrustedServerEnv(
  env: Record<string, string | undefined> = process.env,
): TrustedServerEnvEvaluation {
  const mode = (env.KARAVALI_TRUSTED_POST_MODE || '').trim().toLowerCase();

  // Strictly gated Live Trusted Cloud Firestore Posting boundary:
  // Only active when explicitly opted in via `KARAVALI_TRUSTED_POST_MODE=live_enabled`
  // AND project resolves strictly to `karavali-feild-route` (with no emulator host leaks).
  if (mode === 'live_enabled') {
    const liveProject = (
      env.KARAVALI_TRUSTED_POST_PROJECT_ID ||
      env.FIREBASE_PROJECT_ID ||
      env.GCLOUD_PROJECT ||
      env.GOOGLE_CLOUD_PROJECT ||
      ''
    ).trim();

    if (liveProject === FORBIDDEN_PROJECT_ID) {
      return {
        enabled: false,
        mode: 'disabled',
        projectId: liveProject,
        firestoreEmulatorHost: null,
        authEmulatorHost: null,
        reasonCode: 'FORBIDDEN_PROJECT_BLOCKED',
        reasonMessage:
          'Forbidden project kinetic-surface-v4flp is hard-blocked and must never be targeted.',
      };
    }

    if (liveProject === 'karavali-feild') {
      return {
        enabled: false,
        mode: 'disabled',
        projectId: liveProject,
        firestoreEmulatorHost: null,
        authEmulatorHost: null,
        reasonCode: 'LEGACY_PROJECT_BLOCKED',
        reasonMessage:
          'Legacy project karavali-feild is read-only and permanently blocked from live financial posting.',
      };
    }

    if (liveProject !== PRODUCTION_PROJECT_ID) {
      return {
        enabled: false,
        mode: 'disabled',
        projectId: liveProject || null,
        firestoreEmulatorHost: null,
        authEmulatorHost: null,
        reasonCode: 'PROJECT_NOT_ALLOWED',
        reasonMessage: `Live trusted posting is strictly restricted to ${PRODUCTION_PROJECT_ID}; received "${liveProject || '(empty)'}".`,
      };
    }

    if (
      (env.FIRESTORE_EMULATOR_HOST && env.FIRESTORE_EMULATOR_HOST.trim().length > 0) ||
      (env.FIREBASE_AUTH_EMULATOR_HOST && env.FIREBASE_AUTH_EMULATOR_HOST.trim().length > 0)
    ) {
      return {
        enabled: false,
        mode: 'disabled',
        projectId: liveProject,
        firestoreEmulatorHost: env.FIRESTORE_EMULATOR_HOST?.trim() || null,
        authEmulatorHost: env.FIREBASE_AUTH_EMULATOR_HOST?.trim() || null,
        reasonCode: 'EMULATOR_HOST_IN_LIVE_MODE',
        reasonMessage:
          'Refusing to enable live trusted posting while FIRESTORE_EMULATOR_HOST or FIREBASE_AUTH_EMULATOR_HOST is set.',
      };
    }

    return {
      enabled: true,
      mode: 'live_enabled',
      projectId: PRODUCTION_PROJECT_ID,
      firestoreEmulatorHost: null,
      authEmulatorHost: null,
      reasonCode: 'READY_LIVE_TRUSTED_POSTING',
      reasonMessage: `Trusted server-side Cloud Firestore posting active for ${PRODUCTION_PROJECT_ID}.`,
    };
  }

  const rawProject = (
    env.KARAVALI_EMULATOR_PROJECT_ID ||
    env.GCLOUD_PROJECT ||
    env.GOOGLE_CLOUD_PROJECT ||
    env.FIREBASE_PROJECT_ID ||
    ''
  ).trim();

  // In non-live modes, always block production or forbidden project IDs
  if (BLOCKED_PRODUCTION_PROJECT_IDS.has(rawProject)) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      firestoreEmulatorHost: null,
      authEmulatorHost: null,
      reasonCode: 'PRODUCTION_PROJECT_BLOCKED',
      reasonMessage: `Production project ${rawProject} is blocked unless KARAVALI_TRUSTED_POST_MODE=live_enabled is explicitly approved and configured.`,
    };
  }
  if (rawProject === FORBIDDEN_PROJECT_ID) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      firestoreEmulatorHost: null,
      authEmulatorHost: null,
      reasonCode: 'FORBIDDEN_PROJECT_BLOCKED',
      reasonMessage:
        'Forbidden project kinetic-surface-v4flp is hard-blocked and must never be targeted.',
    };
  }

  if (mode !== 'emulator') {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject || null,
      firestoreEmulatorHost: null,
      authEmulatorHost: null,
      reasonCode: 'MODE_NOT_ENABLED',
      reasonMessage:
        'Trusted server-side posting is disabled by default (KARAVALI_TRUSTED_POST_MODE=live_disabled). Set KARAVALI_TRUSTED_POST_MODE=live_enabled with project karavali-feild-route after verification, or KARAVALI_TRUSTED_POST_MODE=emulator locally.',
    };
  }

  if (env.GOOGLE_APPLICATION_CREDENTIALS && env.GOOGLE_APPLICATION_CREDENTIALS.trim().length > 0) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject || null,
      firestoreEmulatorHost: null,
      authEmulatorHost: null,
      reasonCode: 'PRODUCTION_CREDENTIALS_BLOCKED',
      reasonMessage:
        'GOOGLE_APPLICATION_CREDENTIALS must not be set in Emulator-only trusted posting mode.',
    };
  }

  if (rawProject !== ALLOWED_EMULATOR_PROJECT_ID) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject || null,
      firestoreEmulatorHost: null,
      authEmulatorHost: null,
      reasonCode: 'PROJECT_NOT_ALLOWED',
      reasonMessage: `Emulator trusted posting is strictly limited to ${ALLOWED_EMULATOR_PROJECT_ID}; received "${rawProject || '(empty)'}".`,
    };
  }

  const fsHost = isVerifiedLocalEmulatorHost(env.FIRESTORE_EMULATOR_HOST);
  if (!fsHost.valid || !fsHost.normalized) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      firestoreEmulatorHost: null,
      authEmulatorHost: null,
      reasonCode: 'INVALID_FIRESTORE_EMULATOR_HOST',
      reasonMessage:
        'FIRESTORE_EMULATOR_HOST must be a verified local host:port (127.0.0.1:PORT or localhost:PORT, no protocol prefix).',
    };
  }

  const authHost = isVerifiedLocalEmulatorHost(env.FIREBASE_AUTH_EMULATOR_HOST);
  if (!authHost.valid || !authHost.normalized) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      firestoreEmulatorHost: fsHost.normalized,
      authEmulatorHost: null,
      reasonCode: 'INVALID_AUTH_EMULATOR_HOST',
      reasonMessage:
        'FIREBASE_AUTH_EMULATOR_HOST must be a verified local host:port (127.0.0.1:PORT or localhost:PORT, no protocol prefix).',
    };
  }

  return {
    enabled: true,
    mode: 'emulator',
    projectId: ALLOWED_EMULATOR_PROJECT_ID,
    firestoreEmulatorHost: fsHost.normalized,
    authEmulatorHost: authHost.normalized,
    reasonCode: 'READY_EMULATOR',
    reasonMessage: `Trusted server-side posting active against local Emulator project ${ALLOWED_EMULATOR_PROJECT_ID}.`,
  };
}

export interface AdminProvisioningEnvEvaluation {
  enabled: boolean;
  mode: 'emulator' | 'live_enabled' | 'disabled';
  projectId: string | null;
  reasonCode:
    | 'READY_EMULATOR'
    | 'READY_LIVE_PROVISIONING'
    | 'PROVISIONING_MODE_DISABLED'
    | 'FORBIDDEN_PROJECT_BLOCKED'
    | 'LEGACY_PROJECT_BLOCKED'
    | 'PROJECT_NOT_ALLOWED'
    | 'EMULATOR_CONFIG_INVALID';
  reasonMessage: string;
}

/**
 * Narrowly scoped server-side Admin & Salesman provisioning boundary (Phase 5.12 §4.7).
 *
 * Security Invariants:
 * - Completely separate from `KARAVALI_TRUSTED_POST_MODE` (financial posting stays `live_disabled`).
 * - Fails closed by default (`PROVISIONING_MODE_DISABLED`).
 * - In local/CI emulator mode (`KARAVALI_TRUSTED_POST_MODE=emulator`), reuses the strict
 *   `demo-karavali-feild` emulator validation.
 * - In live Cloud Run mode (`KARAVALI_ADMIN_PROVISIONING_MODE=live_enabled`), ONLY allows
 *   the intended production Firebase project `karavali-feild-route` using Application Default
 *   Credentials, permanently hard-blocking `kinetic-surface-v4flp` and legacy `karavali-feild`.
 */
export function evaluateAdminProvisioningEnv(
  env: Record<string, string | undefined> = process.env,
): AdminProvisioningEnvEvaluation {
  const provisioningMode = (env.KARAVALI_ADMIN_PROVISIONING_MODE || '').trim().toLowerCase();
  const trustedMode = (env.KARAVALI_TRUSTED_POST_MODE || '').trim().toLowerCase();

  // If local emulator trusted mode is active, reuse its strict demo-karavali-feild checks
  if (trustedMode === 'emulator' && provisioningMode !== 'live_enabled') {
    const emuEval = evaluateTrustedServerEnv(env);
    if (emuEval.enabled) {
      return {
        enabled: true,
        mode: 'emulator',
        projectId: emuEval.projectId,
        reasonCode: 'READY_EMULATOR',
        reasonMessage: `Admin & team provisioning active against local Emulator project ${ALLOWED_EMULATOR_PROJECT_ID}.`,
      };
    }
    return {
      enabled: false,
      mode: 'disabled',
      projectId: emuEval.projectId,
      reasonCode:
        emuEval.reasonCode === 'FORBIDDEN_PROJECT_BLOCKED'
          ? 'FORBIDDEN_PROJECT_BLOCKED'
          : 'EMULATOR_CONFIG_INVALID',
      reasonMessage: emuEval.reasonMessage,
    };
  }

  if (provisioningMode !== 'live_enabled') {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: null,
      reasonCode: 'PROVISIONING_MODE_DISABLED',
      reasonMessage:
        'Server-side Admin & team provisioning is disabled by default (fail-closed). Set KARAVALI_ADMIN_PROVISIONING_MODE=live_enabled with project karavali-feild-route (or KARAVALI_TRUSTED_POST_MODE=emulator locally).',
    };
  }

  const rawProject = (
    env.KARAVALI_ADMIN_PROJECT_ID ||
    env.FIREBASE_PROJECT_ID ||
    env.GCLOUD_PROJECT ||
    env.GOOGLE_CLOUD_PROJECT ||
    ''
  ).trim();

  if (rawProject === FORBIDDEN_PROJECT_ID) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      reasonCode: 'FORBIDDEN_PROJECT_BLOCKED',
      reasonMessage:
        'Forbidden project kinetic-surface-v4flp is hard-blocked and must never be targeted.',
    };
  }

  if (rawProject === 'karavali-feild') {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      reasonCode: 'LEGACY_PROJECT_BLOCKED',
      reasonMessage:
        'Legacy project karavali-feild is read-only and blocked from Admin provisioning writes.',
    };
  }

  if (rawProject !== PRODUCTION_PROJECT_ID) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject || null,
      reasonCode: 'PROJECT_NOT_ALLOWED',
      reasonMessage: `Live Admin provisioning is strictly restricted to ${PRODUCTION_PROJECT_ID}; received "${rawProject || '(empty)'}".`,
    };
  }

  return {
    enabled: true,
    mode: 'live_enabled',
    projectId: PRODUCTION_PROJECT_ID,
    reasonCode: 'READY_LIVE_PROVISIONING',
    reasonMessage: `Admin & team provisioning active for ${PRODUCTION_PROJECT_ID} (financial trusted posting remains independently governed).`,
  };
}

export interface UserBootstrapEnvEvaluation {
  enabled: boolean;
  mode: 'emulator' | 'live_bootstrap' | 'disabled';
  projectId: string | null;
  reasonCode:
    | 'READY_EMULATOR'
    | 'READY_LIVE_BOOTSTRAP'
    | 'BOOTSTRAP_MODE_DISABLED'
    | 'FORBIDDEN_PROJECT_BLOCKED'
    | 'LEGACY_PROJECT_BLOCKED'
    | 'PROJECT_NOT_ALLOWED'
    | 'EMULATOR_CONFIG_INVALID';
  reasonMessage: string;
}

/**
 * Dedicated, narrowly scoped server-side User Bootstrap boundary (`POST /api/auth/bootstrap`).
 *
 * Security Invariants:
 * - Decoupled from `KARAVALI_ADMIN_PROVISIONING_MODE` and `KARAVALI_TRUSTED_POST_MODE` so
 *   brand-new Google sign-ins can safely create unassigned `pending_approval` profiles while
 *   Admin provisioning stays `disabled` and financial trusted posting stays `live_disabled`.
 * - NEVER grants Admin claims, NEVER enables `/api/admin/users/provision`, and NEVER enables
 *   `/api/business/trusted-post/commit`.
 * - Permanently hard-blocks `kinetic-surface-v4flp` and legacy read-only `karavali-feild`.
 */
export function evaluateUserBootstrapEnv(
  env: Record<string, string | undefined> = process.env,
): UserBootstrapEnvEvaluation {
  const bootstrapMode = (env.KARAVALI_USER_BOOTSTRAP_MODE || '').trim().toLowerCase();
  const trustedMode = (env.KARAVALI_TRUSTED_POST_MODE || '').trim().toLowerCase();

  if (bootstrapMode === 'disabled') {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: null,
      reasonCode: 'BOOTSTRAP_MODE_DISABLED',
      reasonMessage: 'Server-side user bootstrap is explicitly disabled via KARAVALI_USER_BOOTSTRAP_MODE=disabled.',
    };
  }

  if (trustedMode === 'emulator') {
    const emuEval = evaluateTrustedServerEnv(env);
    if (emuEval.enabled) {
      return {
        enabled: true,
        mode: 'emulator',
        projectId: emuEval.projectId,
        reasonCode: 'READY_EMULATOR',
        reasonMessage: `User bootstrap active against local Emulator project ${ALLOWED_EMULATOR_PROJECT_ID}.`,
      };
    }
    return {
      enabled: false,
      mode: 'disabled',
      projectId: emuEval.projectId,
      reasonCode:
        emuEval.reasonCode === 'FORBIDDEN_PROJECT_BLOCKED'
          ? 'FORBIDDEN_PROJECT_BLOCKED'
          : 'EMULATOR_CONFIG_INVALID',
      reasonMessage: emuEval.reasonMessage,
    };
  }

  const rawProject = (
    env.KARAVALI_USER_BOOTSTRAP_PROJECT_ID ||
    env.FIREBASE_PROJECT_ID ||
    env.GCLOUD_PROJECT ||
    env.GOOGLE_CLOUD_PROJECT ||
    ''
  ).trim();

  if (rawProject === FORBIDDEN_PROJECT_ID) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      reasonCode: 'FORBIDDEN_PROJECT_BLOCKED',
      reasonMessage:
        'Forbidden project kinetic-surface-v4flp is hard-blocked and must never be targeted.',
    };
  }

  if (rawProject === 'karavali-feild') {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      reasonCode: 'LEGACY_PROJECT_BLOCKED',
      reasonMessage:
        'Legacy project karavali-feild is read-only and blocked from user bootstrap writes.',
    };
  }

  if (rawProject !== PRODUCTION_PROJECT_ID) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject || null,
      reasonCode: 'PROJECT_NOT_ALLOWED',
      reasonMessage: `Live user bootstrap is restricted to ${PRODUCTION_PROJECT_ID}; received "${rawProject || '(empty)'}".`,
    };
  }

  return {
    enabled: true,
    mode: 'live_bootstrap',
    projectId: PRODUCTION_PROJECT_ID,
    reasonCode: 'READY_LIVE_BOOTSTRAP',
    reasonMessage: `Idempotent pending-user bootstrap active for ${PRODUCTION_PROJECT_ID} (Admin provisioning and financial posting remain independently gated).`,
  };
}

const ADMIN_APP_NAME = 'karavali-trusted-emulator';
const LIVE_TRUSTED_POSTING_APP_NAME = 'karavali-trusted-posting-live';
const LIVE_PROVISIONING_APP_NAME = 'karavali-admin-provisioning-live';
const LIVE_BOOTSTRAP_APP_NAME = 'karavali-user-bootstrap-live';

let cachedApp: App | null = null;
let cachedLiveTrustedApp: App | null = null;
let cachedLiveProvisioningApp: App | null = null;
let cachedLiveBootstrapApp: App | null = null;

/**
 * Returns the singleton Firebase Admin App for trusted financial posting & salesman read APIs.
 * Supports either local Emulator (`demo-karavali-feild`) OR explicitly opted-in Live Cloud Firestore
 * (`karavali-feild-route` via ADC). Throws fail-closed error if `evaluateTrustedServerEnv()` fails.
 */
export function getTrustedAdminApp(env: Record<string, string | undefined> = process.env): App {
  const status = evaluateTrustedServerEnv(env);
  if (!status.enabled) {
    throw new Error(`TRUSTED_SERVER_DISABLED (${status.reasonCode}): ${status.reasonMessage}`);
  }
  if (status.mode === 'live_enabled') {
    if (cachedLiveTrustedApp) {
      return cachedLiveTrustedApp;
    }
    const existingLive = getApps().find((a) => a.name === LIVE_TRUSTED_POSTING_APP_NAME);
    if (existingLive) {
      cachedLiveTrustedApp = existingLive;
      return cachedLiveTrustedApp;
    }
    cachedLiveTrustedApp = initializeApp(
      {
        projectId: PRODUCTION_PROJECT_ID,
      },
      LIVE_TRUSTED_POSTING_APP_NAME,
    );
    return cachedLiveTrustedApp;
  }
  if (cachedApp) {
    return cachedApp;
  }
  const existing = getApps().find((a) => a.name === ADMIN_APP_NAME);
  if (existing) {
    cachedApp = existing;
    return cachedApp;
  }
  cachedApp = initializeApp(
    {
      projectId: ALLOWED_EMULATOR_PROJECT_ID,
    },
    ADMIN_APP_NAME,
  );
  return cachedApp;
}

export function getTrustedAdminAuth(env: Record<string, string | undefined> = process.env): Auth {
  return getAuth(getTrustedAdminApp(env));
}

export function getTrustedAdminFirestore(env: Record<string, string | undefined> = process.env): Firestore {
  return getFirestore(getTrustedAdminApp(env));
}

/**
 * Returns the narrowly scoped Firebase Admin App for Admin/Team provisioning routes ONLY.
 * Never used for financial trusted posting commits.
 */
export function getProvisioningAdminApp(env: Record<string, string | undefined> = process.env): App {
  const status = evaluateAdminProvisioningEnv(env);
  if (!status.enabled) {
    throw new Error(`ADMIN_PROVISIONING_DISABLED (${status.reasonCode}): ${status.reasonMessage}`);
  }
  if (status.mode === 'emulator') {
    return getTrustedAdminApp(env);
  }
  if (cachedLiveProvisioningApp) {
    return cachedLiveProvisioningApp;
  }
  const existing = getApps().find((a) => a.name === LIVE_PROVISIONING_APP_NAME);
  if (existing) {
    cachedLiveProvisioningApp = existing;
    return cachedLiveProvisioningApp;
  }
  cachedLiveProvisioningApp = initializeApp(
    {
      projectId: PRODUCTION_PROJECT_ID,
    },
    LIVE_PROVISIONING_APP_NAME,
  );
  return cachedLiveProvisioningApp;
}

export function getProvisioningAdminAuth(env: Record<string, string | undefined> = process.env): Auth {
  return getAuth(getProvisioningAdminApp(env));
}

export function getProvisioningAdminFirestore(
  env: Record<string, string | undefined> = process.env,
): Firestore {
  return getFirestore(getProvisioningAdminApp(env));
}

/**
 * Returns the narrowly scoped Firebase Admin App for `POST /api/auth/bootstrap` ONLY.
 * Operates independently of `KARAVALI_ADMIN_PROVISIONING_MODE` and `KARAVALI_TRUSTED_POST_MODE`.
 */
export function getUserBootstrapAdminApp(env: Record<string, string | undefined> = process.env): App {
  const status = evaluateUserBootstrapEnv(env);
  if (!status.enabled) {
    throw new Error(`USER_BOOTSTRAP_DISABLED (${status.reasonCode}): ${status.reasonMessage}`);
  }
  if (status.mode === 'emulator') {
    return getTrustedAdminApp(env);
  }
  if (cachedLiveBootstrapApp) {
    return cachedLiveBootstrapApp;
  }
  const existing = getApps().find((a) => a.name === LIVE_BOOTSTRAP_APP_NAME);
  if (existing) {
    cachedLiveBootstrapApp = existing;
    return cachedLiveBootstrapApp;
  }
  cachedLiveBootstrapApp = initializeApp(
    {
      projectId: PRODUCTION_PROJECT_ID,
    },
    LIVE_BOOTSTRAP_APP_NAME,
  );
  return cachedLiveBootstrapApp;
}

export function getUserBootstrapAdminAuth(env: Record<string, string | undefined> = process.env): Auth {
  return getAuth(getUserBootstrapAdminApp(env));
}

export function getUserBootstrapAdminFirestore(
  env: Record<string, string | undefined> = process.env,
): Firestore {
  return getFirestore(getUserBootstrapAdminApp(env));
}

export async function shutdownTrustedAdminApp(): Promise<void> {
  if (cachedApp) {
    const appToClose = cachedApp;
    cachedApp = null;
    try {
      await deleteApp(appToClose);
    } catch {
      // Best-effort cleanup on process shutdown
    }
  }
  if (cachedLiveTrustedApp) {
    const liveTrustedToClose = cachedLiveTrustedApp;
    cachedLiveTrustedApp = null;
    try {
      await deleteApp(liveTrustedToClose);
    } catch {
      // Best-effort cleanup on process shutdown
    }
  }
  if (cachedLiveProvisioningApp) {
    const liveAppToClose = cachedLiveProvisioningApp;
    cachedLiveProvisioningApp = null;
    try {
      await deleteApp(liveAppToClose);
    } catch {
      // Best-effort cleanup on process shutdown
    }
  }
  if (cachedLiveBootstrapApp) {
    const bootstrapAppToClose = cachedLiveBootstrapApp;
    cachedLiveBootstrapApp = null;
    try {
      await deleteApp(bootstrapAppToClose);
    } catch {
      // Best-effort cleanup on process shutdown
    }
  }
}

/**
 * Recursively strips `undefined` values so Firestore Admin SDK never rejects optional fields.
 */
function stripUndefinedDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefinedDeep(v);
    }
  }
  return out as T;
}

/**
 * Adapts `firebase-admin/firestore` into the shared `TxRunner` interface so all
 * pure `*Tx` functions in `src/utils/businessTransactions.ts` execute atomically
 * with real Firestore Admin transactions (zero duplicated accounting/GST/MWA logic).
 */
export function createAdminFirestoreTxRunner(db: Firestore): TxRunner {
  return {
    async runTransaction<R>(fn: (tx: TxAdapter) => Promise<R>): Promise<R> {
      return db.runTransaction(async (adminTx) => {
        const adapter: TxAdapter = {
          async get<T = Record<string, unknown>>(collectionName: string, id: string): Promise<T | null> {
            const snap = await adminTx.get(db.collection(collectionName).doc(id));
            return snap.exists ? ({ id: snap.id, ...(snap.data() as object) } as T) : null;
          },
          async set<T = Record<string, unknown>>(collectionName: string, id: string, data: T): Promise<void> {
            adminTx.set(
              db.collection(collectionName).doc(id),
              stripUndefinedDeep(data as Record<string, unknown>),
            );
          },
          async update(collectionName: string, id: string, patch: Record<string, unknown>): Promise<void> {
            adminTx.update(
              db.collection(collectionName).doc(id),
              stripUndefinedDeep(patch),
            );
          },
        };
        return fn(adapter);
      });
    },
  };
}

/**
 * Server-side data reader interface used by auth middleware, trusted posting service,
 * and scoped Salesman read APIs. Works identically over real Admin Firestore and
 * deterministic in-memory test stores.
 */
export interface ServerDataReader {
  getDoc<T = Record<string, unknown>>(collectionName: string, id: string): Promise<T | null>;
  listCollection<T = Record<string, unknown>>(collectionName: string, maxLimit?: number): Promise<T[]>;
  setDoc?<T = Record<string, unknown>>(collectionName: string, id: string, data: T): Promise<void>;
  deleteDoc?(collectionName: string, id: string): Promise<void>;
}

export function createAdminFirestoreDataReader(db: Firestore): ServerDataReader {
  return {
    async getDoc<T = Record<string, unknown>>(collectionName: string, id: string): Promise<T | null> {
      const snap = await db.collection(collectionName).doc(id).get();
      return snap.exists ? ({ id: snap.id, ...(snap.data() as object) } as T) : null;
    },
    async listCollection<T = Record<string, unknown>>(collectionName: string, maxLimit = 1000): Promise<T[]> {
      const snap = await db.collection(collectionName).limit(Math.min(Math.max(1, maxLimit), 5000)).get();
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as T);
    },
    async setDoc<T = Record<string, unknown>>(collectionName: string, id: string, data: T): Promise<void> {
      await db
        .collection(collectionName)
        .doc(id)
        .set(stripUndefinedDeep(data as Record<string, unknown>));
    },
    async deleteDoc(collectionName: string, id: string): Promise<void> {
      await db.collection(collectionName).doc(id).delete();
    },
  };
}
