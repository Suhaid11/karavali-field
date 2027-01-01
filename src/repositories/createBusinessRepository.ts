import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import type { BusinessRepository } from './businessRepository';
import { PreviewBusinessRepository } from './previewBusinessRepository';
import { FirestoreBusinessRepository } from './firestoreBusinessRepository';
import {
  EnvironmentBlockedError,
  parseEmulatorHost,
  resolveBusinessEnvironment,
} from '../utils/businessEnv';

const CONNECTED_EMULATOR_APPS = new Set<string>();

function getOrCreateEmulatorFirestore(projectId: string, emulatorHost: string): Firestore {
  const { hostname, port } = parseEmulatorHost(emulatorHost);
  const appName = `karavali-biz-emulator-${projectId}`;
  const existing = getApps().find((a) => a.name === appName);
  const app: FirebaseApp =
    existing ??
    initializeApp(
      {
        // Demo-only dummy credentials; never uses production keys or endpoints.
        apiKey: 'demo-emulator-api-key',
        authDomain: `${projectId}.firebaseapp.com`,
        projectId,
      },
      appName,
    );

  const db = getFirestore(app);
  if (!CONNECTED_EMULATOR_APPS.has(appName)) {
    connectFirestoreEmulator(db, hostname, port);
    CONNECTED_EMULATOR_APPS.add(appName);
  }
  return db;
}

/**
 * Single factory selecting the BusinessRepository implementation strictly from
 * the resolved environment. Never silently falls back from Emulator to Preview
 * or to live production Firestore.
 */
export function createBusinessRepository(options?: {
  useEmulator?: boolean;
  emulatorHost?: string;
  projectId?: string;
  liveWritesApproved?: boolean;
  organizationId?: string;
}): BusinessRepository {
  const env = resolveBusinessEnvironment(options);

  if (env.mode === 'preview') {
    return new PreviewBusinessRepository();
  }

  if (env.mode === 'emulator') {
    if (!env.emulatorHost) {
      throw new EnvironmentBlockedError(
        'invalid_emulator_host',
        'Emulator host must be configured for Emulator mode.',
      );
    }
    const emuDb = getOrCreateEmulatorFirestore(env.projectId, env.emulatorHost);
    return new FirestoreBusinessRepository(emuDb, env, options?.organizationId);
  }

  throw new EnvironmentBlockedError(
    'live_writes_disabled',
    `Business repository cannot bind to "${env.mode}" mode: ${env.reason}`,
  );
}
