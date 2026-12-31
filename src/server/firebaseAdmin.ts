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
  mode: 'emulator' | 'disabled';
  projectId: string | null;
  firestoreEmulatorHost: string | null;
  authEmulatorHost: string | null;
  reasonCode:
    | 'READY_EMULATOR'
    | 'MODE_NOT_ENABLED'
    | 'PRODUCTION_PROJECT_BLOCKED'
    | 'FORBIDDEN_PROJECT_BLOCKED'
    | 'PROJECT_NOT_ALLOWED'
    | 'PRODUCTION_CREDENTIALS_BLOCKED'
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
  const rawProject = (
    env.KARAVALI_EMULATOR_PROJECT_ID ||
    env.GCLOUD_PROJECT ||
    env.GOOGLE_CLOUD_PROJECT ||
    env.FIREBASE_PROJECT_ID ||
    ''
  ).trim();

  // Always block production or forbidden project IDs regardless of mode
  if (BLOCKED_PRODUCTION_PROJECT_IDS.has(rawProject)) {
    return {
      enabled: false,
      mode: 'disabled',
      projectId: rawProject,
      firestoreEmulatorHost: null,
      authEmulatorHost: null,
      reasonCode: 'PRODUCTION_PROJECT_BLOCKED',
      reasonMessage:
        `Production project ${rawProject} is permanently blocked from trusted posting in Phase 5.6 (live_disabled).`,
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
        'Trusted server-side posting is disabled by default (fail-closed). Set KARAVALI_TRUSTED_POST_MODE=emulator with local demo-karavali-feild Auth and Firestore emulators.',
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
      reasonMessage: `Trusted posting is strictly limited to ${ALLOWED_EMULATOR_PROJECT_ID}; received "${rawProject || '(empty)'}".`,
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

const ADMIN_APP_NAME = 'karavali-trusted-emulator';

let cachedApp: App | null = null;

/**
 * Returns the singleton Emulator-only Firebase Admin App.
 * Throws fail-closed error if environment does not pass `evaluateTrustedServerEnv()`.
 */
export function getTrustedAdminApp(env: Record<string, string | undefined> = process.env): App {
  const status = evaluateTrustedServerEnv(env);
  if (!status.enabled) {
    throw new Error(`TRUSTED_SERVER_DISABLED (${status.reasonCode}): ${status.reasonMessage}`);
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

export async function shutdownTrustedAdminApp(): Promise<void> {
  if (!cachedApp) return;
  const appToClose = cachedApp;
  cachedApp = null;
  try {
    await deleteApp(appToClose);
  } catch {
    // Best-effort cleanup on process shutdown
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
  };
}
