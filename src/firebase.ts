import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';

const FORBIDDEN_FIREBASE_PROJECT_ID = 'kinetic-surface-v4flp';

function readBuildEnv(key: string): string | undefined {
  if (typeof import.meta === 'undefined' || !import.meta.env) return undefined;
  const val = (import.meta.env as Record<string, string | undefined>)[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBVoFY6TIaXkuOJSDFF-Bcib_9PnNREhOg',
  authDomain: 'karavali-feild-route.firebaseapp.com',
  projectId: 'karavali-feild-route',
  storageBucket: 'karavali-feild-route.firebasestorage.app',
  messagingSenderId: '954577863974',
  appId: '1:954577863974:web:f0b6fe0bf77ef4c3d06de7',
  measurementId: 'G-9BLL1FH1JF',
} as const;

export const firebaseConfig = {
  apiKey: readBuildEnv('VITE_FIREBASE_API_KEY') ?? DEFAULT_FIREBASE_CONFIG.apiKey,
  authDomain: readBuildEnv('VITE_FIREBASE_AUTH_DOMAIN') ?? DEFAULT_FIREBASE_CONFIG.authDomain,
  projectId: readBuildEnv('VITE_FIREBASE_PROJECT_ID') ?? DEFAULT_FIREBASE_CONFIG.projectId,
  storageBucket: readBuildEnv('VITE_FIREBASE_STORAGE_BUCKET') ?? DEFAULT_FIREBASE_CONFIG.storageBucket,
  messagingSenderId:
    readBuildEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') ?? DEFAULT_FIREBASE_CONFIG.messagingSenderId,
  appId: readBuildEnv('VITE_FIREBASE_APP_ID') ?? DEFAULT_FIREBASE_CONFIG.appId,
  measurementId: readBuildEnv('VITE_FIREBASE_MEASUREMENT_ID') ?? DEFAULT_FIREBASE_CONFIG.measurementId,
};

if (firebaseConfig.projectId === FORBIDDEN_FIREBASE_PROJECT_ID) {
  throw new Error(
    `Refusing to initialize browser Firebase SDK against forbidden project "${FORBIDDEN_FIREBASE_PROJECT_ID}".`,
  );
}

const app = getApps().some((a) => a.name === '[DEFAULT]') ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errMsg = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', { operationType, path, error: errMsg });
  throw new Error(errInfo.error);
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on nonexistent test doc still proves Firestore is reachable
    return true;
  }
}

export const BOOTSTRAP_ADMIN_EMAIL: string =
  (typeof import.meta !== 'undefined' &&
    typeof (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_BOOTSTRAP_ADMIN_EMAIL === 'string' &&
    (import.meta as { env?: Record<string, string | undefined> }).env!.VITE_BOOTSTRAP_ADMIN_EMAIL!.trim()) ||
  '';
