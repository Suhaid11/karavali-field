import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  type User as FirebaseUser,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import {
  ACTIVE_REDIRECT_RESULT_TIMEOUT_MS,
  configureAuthPersistence,
  consumeRedirectSignInPending,
  DEFAULT_REDIRECT_RESULT_TIMEOUT_MS,
  executeGoogleSignIn,
  extractFirebaseAuthErrorCode,
  markRedirectSignInPending,
  resolveGoogleSignInStrategy,
  resolveStartupRedirectResult,
  type AdaptiveSignInResult,
  type AuthPersistenceSetupResult,
  type StartupRedirectOutcome,
} from './utils/authFlow';
import {
  recordAuthLifecycleEvent,
  setAuthDiagnosticsContext,
  type AuthPersistenceMode,
} from './utils/authDiagnostics';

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

let configuredPersistenceMode: AuthPersistenceMode = 'unconfigured';
let authPersistencePromise: Promise<AuthPersistenceSetupResult> | null = null;

setAuthDiagnosticsContext({
  projectId: firebaseConfig.projectId,
  origin: typeof window !== 'undefined' && window.location ? window.location.origin : 'non-browser',
  persistenceMode: 'unconfigured',
});

recordAuthLifecycleEvent({
  event: 'auth_init',
  uid: auth.currentUser?.uid ?? null,
  hasCurrentUser: Boolean(auth.currentUser),
  projectId: firebaseConfig.projectId,
  detail: {
    authDomain: firebaseConfig.authDomain,
  },
});

/**
 * Explicitly configures and awaits durable `browserLocalPersistence` (with a deliberate,
 * tested fallback to `browserSessionPersistence` if local storage is blocked, e.g. Safari Private Mode).
 * Must be awaited before sign-in and startup redirect resolution so sessions never fall back silently.
 */
export function ensureAuthPersistenceReady(): Promise<AuthPersistenceSetupResult> {
  if (typeof window === 'undefined') {
    return Promise.resolve({
      mode: 'local',
      fellBackToSession: false,
      errorCode: null,
      errorMessage: null,
    });
  }
  if (!authPersistencePromise) {
    authPersistencePromise = configureAuthPersistence({
      setLocalPersistenceFn: () => setPersistence(auth, browserLocalPersistence),
      setSessionPersistenceFn: () => setPersistence(auth, browserSessionPersistence),
    }).then((result) => {
      configuredPersistenceMode = result.mode;
      setAuthDiagnosticsContext({
        persistenceMode: result.mode,
        persistenceFallbackReason: result.fellBackToSession ? result.errorMessage : null,
      });
      if (result.mode === 'local') {
        recordAuthLifecycleEvent({
          event: 'persistence_configured',
          uid: auth.currentUser?.uid ?? null,
          hasCurrentUser: Boolean(auth.currentUser),
          persistenceMode: 'local',
          detail: { persistence: 'browserLocalPersistence' },
        });
      } else if (result.mode === 'session') {
        recordAuthLifecycleEvent({
          event: 'persistence_fallback',
          uid: auth.currentUser?.uid ?? null,
          hasCurrentUser: Boolean(auth.currentUser),
          persistenceMode: 'session',
          detail: {
            persistence: 'browserSessionPersistence',
            fallbackFrom: 'browserLocalPersistence',
            reasonCode: result.errorCode,
          },
        });
      } else {
        recordAuthLifecycleEvent({
          event: 'persistence_failed',
          uid: auth.currentUser?.uid ?? null,
          hasCurrentUser: Boolean(auth.currentUser),
          persistenceMode: 'failed',
          detail: {
            reasonCode: result.errorCode,
          },
        });
      }
      return result;
    });
  }
  return authPersistencePromise;
}

export function getConfiguredPersistenceMode(): AuthPersistenceMode {
  return configuredPersistenceMode;
}

// Kick off explicit browserLocalPersistence setup immediately on module load in browser environments
if (typeof window !== 'undefined') {
  void ensureAuthPersistenceReady();
}

/**
 * Initiates Google Sign-In safely across desktop, iPhone Safari, Android Chrome, and PWAs:
 * - Awaits explicit `browserLocalPersistence` (or `browserSessionPersistence` fallback) first.
 * - Uses `signInWithPopup` first on desktop AND on cross-origin mobile/Safari hosts (per
 *   Firebase Redirect Best Practices Option 2) so Safari 16.1+ ITP third-party storage blocks
 *   never silently drop the session on return.
 * - Automatically falls back to `signInWithRedirect` ONLY on `auth/popup-blocked` or
 *   `auth/operation-not-supported-in-this-environment`.
 */
export async function signInWithGoogleAdaptive(): Promise<AdaptiveSignInResult> {
  await ensureAuthPersistenceReady();

  const strategy = resolveGoogleSignInStrategy({
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    innerWidth: typeof window !== 'undefined' ? window.innerWidth : undefined,
    matchMedia:
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? (q) => window.matchMedia(q)
        : undefined,
    hostname: typeof window !== 'undefined' ? window.location.hostname : '',
    authDomain: firebaseConfig.authDomain,
    isStandalonePwa:
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
        Boolean((navigator as { standalone?: boolean } | undefined)?.standalone)),
  });

  recordAuthLifecycleEvent({
    event: 'signin_started',
    uid: auth.currentUser?.uid ?? null,
    hasCurrentUser: Boolean(auth.currentUser),
    detail: {
      strategy: strategy.useRedirect ? 'redirect' : 'popup',
      reason: strategy.reason,
      crossOriginAuthDomain: strategy.crossOriginAuthDomain,
      isSafariOrIos: strategy.isSafariOrIos,
    },
  });

  try {
    const result = await executeGoogleSignIn({
      useRedirect: strategy.useRedirect,
      allowRedirectFallback: !strategy.crossOriginAuthDomain,
      signInWithPopupFn: () => signInWithPopup(auth, googleProvider),
      signInWithRedirectFn: () => {
        markRedirectSignInPending();
        return signInWithRedirect(auth, googleProvider);
      },
    });
    recordAuthLifecycleEvent({
      event:
        result.method === 'cancelled'
          ? 'signin_cancelled'
          : result.method === 'popup_blocked_cross_origin'
            ? 'signin_failed'
            : 'signin_completed',
      uid: auth.currentUser?.uid ?? null,
      hasCurrentUser: Boolean(auth.currentUser),
      detail: {
        method: result.method,
        fallbackErrorCode: result.fallbackErrorCode ?? null,
        cancelledErrorCode: result.cancelledErrorCode ?? null,
        crossOriginAuthDomain: strategy.crossOriginAuthDomain,
      },
    });
    return result;
  } catch (err) {
    recordAuthLifecycleEvent({
      event: 'signin_failed',
      uid: auth.currentUser?.uid ?? null,
      hasCurrentUser: Boolean(auth.currentUser),
      detail: {
        errorCode: extractFirebaseAuthErrorCode(err) || 'unknown',
      },
    });
    throw err;
  }
}

/**
 * Captures a returning Google redirect sign-in credential on app startup,
 * ensures persistence is configured first, force-refreshes the ID token (`getIdToken(true)`),
 * and returns any formatted `auth/*` error.
 */
export async function resolveGoogleRedirectOnStartup(): Promise<StartupRedirectOutcome<FirebaseUser>> {
  await ensureAuthPersistenceReady();
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const hadPendingRedirect = consumeRedirectSignInPending();
  const timeoutMs = hadPendingRedirect
    ? ACTIVE_REDIRECT_RESULT_TIMEOUT_MS
    : DEFAULT_REDIRECT_RESULT_TIMEOUT_MS;
  const outcome = await resolveStartupRedirectResult<FirebaseUser>(
    () => getRedirectResult(auth),
    hostname,
    timeoutMs,
  );
  recordAuthLifecycleEvent({
    event: 'redirect_result_checked',
    uid: outcome.user?.uid ?? auth.currentUser?.uid ?? null,
    hasCurrentUser: Boolean(outcome.user || auth.currentUser),
    detail: {
      hadPendingRedirect,
      receivedUser: Boolean(outcome.user),
      tokenRefreshed: outcome.tokenRefreshed,
      timedOut: Boolean(outcome.timedOut),
      errorCode: outcome.errorCode,
    },
  });
  return outcome;
}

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
  'suhaid.dev@gmail.com';
