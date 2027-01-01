/**
 * Adaptive Google Sign-In flow helper (Desktop popup + Mobile/Touch redirect + Popup fallback).
 *
 * Keeps Firebase Auth sign-in reliable on iOS Safari, Android Chrome, installed PWAs, and
 * browsers with strict popup blockers while preserving fast desktop popup sign-in.
 */

export interface AuthDeviceEnvironment {
  userAgent?: string;
  innerWidth?: number;
  matchMedia?: (query: string) => { matches: boolean };
  hostname?: string;
  authDomain?: string;
  isStandalonePwa?: boolean;
}

export interface RedirectCredentialLike {
  user: {
    getIdToken: (forceRefresh?: boolean) => Promise<string>;
  };
}

export const MOBILE_UA_REGEX = /Android|iPhone|iPad|iPod|Mobile|IEMobile|Opera Mini/i;
export const IOS_WEBKIT_REGEX = /iPhone|iPad|iPod/i;
export const SAFARI_UA_REGEX = /Safari/i;
export const CHROME_OR_OTHER_UA_REGEX = /Chrome|CriOS|FxiOS|EdgiOS|Android/i;
export const NARROW_VIEWPORT_MAX_PX = 768;

/**
 * Returns true when the hosted app origin differs from Firebase's `authDomain`
 * (e.g. `karavali-field-route.ai.studio` vs `karavali-feild-route.firebaseapp.com`).
 * Per Firebase Redirect Best Practices, cross-origin `signInWithRedirect` relies on
 * third-party storage blocked by Safari 16.1+, iOS WebKit, and modern partitioned browsers.
 */
export function isCrossOriginAuthDomain(hostname?: string, authDomain?: string): boolean {
  const host = (hostname || '').trim().toLowerCase();
  const domain = (authDomain || '').trim().toLowerCase();
  if (!host || !domain) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return false;
  return host !== domain;
}

/**
 * Returns true for iOS/iPadOS browsers (all use WebKit with ITP) or macOS Safari.
 */
export function isSafariOrIosWebKit(userAgent?: string): boolean {
  const ua = userAgent || '';
  if (!ua) return false;
  if (IOS_WEBKIT_REGEX.test(ua)) return true;
  return SAFARI_UA_REGEX.test(ua) && !CHROME_OR_OTHER_UA_REGEX.test(ua);
}

/**
 * Returns true when the current browser/device is mobile/touch/narrow and would prefer redirect
 * ONLY when same-origin auth helper (`hostname === authDomain`) is active.
 */
export function shouldUseRedirectAuth(env?: AuthDeviceEnvironment): boolean {
  const target: AuthDeviceEnvironment =
    env ??
    (typeof window !== 'undefined'
      ? {
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
          innerWidth: window.innerWidth,
          matchMedia: typeof window.matchMedia === 'function' ? (q) => window.matchMedia(q) : undefined,
        }
      : {});

  const isCoarsePointer = Boolean(target.matchMedia?.('(pointer: coarse)')?.matches);
  const isMobileUa = Boolean(target.userAgent && MOBILE_UA_REGEX.test(target.userAgent));
  const isNarrowViewport =
    typeof target.innerWidth === 'number' &&
    Number.isFinite(target.innerWidth) &&
    target.innerWidth > 0 &&
    target.innerWidth <= NARROW_VIEWPORT_MAX_PX;

  return isCoarsePointer || isMobileUa || isNarrowViewport;
}

export interface GoogleSignInStrategyDecision {
  useRedirect: boolean;
  reason:
    | 'cross_origin_safari_ios_popup_first'
    | 'cross_origin_mobile_popup_first'
    | 'same_origin_mobile_redirect'
    | 'desktop_popup';
  crossOriginAuthDomain: boolean;
  isSafariOrIos: boolean;
}

/**
 * Firebase-documented Sign-In strategy resolver (`redirect-best-practices` Option 2 + Option 3):
 * - When the app is hosted on an origin different from `firebaseConfig.authDomain`
 *   (e.g. `karavali-field-route.ai.studio` -> `karavali-feild-route.firebaseapp.com`),
 *   Safari 16.1+, iOS WebKit, and Chrome Storage Partitioning block cross-origin third-party
 *   storage used by `signInWithRedirect`, causing `getRedirectResult()` to return `null` and
 *   sessions to fail or drop.
 * - Therefore, on cross-origin hosts we use `signInWithPopup` first (synchronously inside the
 *   user's tap/click handler — permitted on iOS Safari & Android Chrome) and fall back to
 *   `signInWithRedirect` ONLY if the browser explicitly blocks popups or does not support popups.
 * - When same-origin `/__/auth/` reverse proxy is active (`hostname === authDomain`), mobile
 *   and touch devices can safely use `signInWithRedirect`.
 */
export function resolveGoogleSignInStrategy(env?: AuthDeviceEnvironment): GoogleSignInStrategyDecision {
  const target: AuthDeviceEnvironment =
    env ??
    (typeof window !== 'undefined'
      ? {
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
          innerWidth: window.innerWidth,
          matchMedia: typeof window.matchMedia === 'function' ? (q) => window.matchMedia(q) : undefined,
          hostname: window.location?.hostname || '',
          isStandalonePwa:
            Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
            Boolean((navigator as { standalone?: boolean } | undefined)?.standalone),
        }
      : {});

  const crossOrigin = isCrossOriginAuthDomain(target.hostname, target.authDomain);
  const safariOrIos = isSafariOrIosWebKit(target.userAgent);
  const mobileLike = shouldUseRedirectAuth(target);

  if (crossOrigin && (safariOrIos || target.isStandalonePwa)) {
    return {
      useRedirect: false,
      reason: 'cross_origin_safari_ios_popup_first',
      crossOriginAuthDomain: true,
      isSafariOrIos: safariOrIos,
    };
  }

  if (crossOrigin && mobileLike) {
    return {
      useRedirect: false,
      reason: 'cross_origin_mobile_popup_first',
      crossOriginAuthDomain: true,
      isSafariOrIos: safariOrIos,
    };
  }

  if (mobileLike) {
    return {
      useRedirect: true,
      reason: 'same_origin_mobile_redirect',
      crossOriginAuthDomain: crossOrigin,
      isSafariOrIos: safariOrIos,
    };
  }

  return {
    useRedirect: false,
    reason: 'desktop_popup',
    crossOriginAuthDomain: crossOrigin,
    isSafariOrIos: safariOrIos,
  };
}

export interface AuthPersistenceSetupResult {
  mode: 'local' | 'session' | 'failed';
  fellBackToSession: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * Explicitly configures durable Firebase Auth persistence (`browserLocalPersistence`)
 * with a deliberate, tested fallback to `browserSessionPersistence` if local storage
 * is restricted (e.g. Safari Private Browsing). Never silently chooses `inMemoryPersistence`.
 */
export async function configureAuthPersistence(params: {
  setLocalPersistenceFn: () => Promise<void>;
  setSessionPersistenceFn: () => Promise<void>;
}): Promise<AuthPersistenceSetupResult> {
  try {
    await params.setLocalPersistenceFn();
    return {
      mode: 'local',
      fellBackToSession: false,
      errorCode: null,
      errorMessage: null,
    };
  } catch (localErr) {
    const localCode = extractFirebaseAuthErrorCode(localErr) || 'storage/local-unavailable';
    const localMsg = localErr instanceof Error ? localErr.message : 'Local browser persistence unavailable.';
    try {
      await params.setSessionPersistenceFn();
      return {
        mode: 'session',
        fellBackToSession: true,
        errorCode: localCode,
        errorMessage: localMsg,
      };
    } catch (sessionErr) {
      const sessionCode = extractFirebaseAuthErrorCode(sessionErr) || 'storage/session-unavailable';
      const sessionMsg =
        sessionErr instanceof Error ? sessionErr.message : 'Browser session persistence unavailable.';
      return {
        mode: 'failed',
        fellBackToSession: false,
        errorCode: sessionCode,
        errorMessage: `${localMsg} Fallback failed: ${sessionMsg}`,
      };
    }
  }
}

/**
 * Extracts a Firebase Auth error code (`auth/...`) if present on an unknown thrown value.
 */
export function extractFirebaseAuthErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const raw = (err as { code?: unknown }).code;
    if (typeof raw === 'string') return raw.trim();
  }
  return '';
}

/**
 * Returns true when the user intentionally closed or superseded the Google sign-in popup.
 * User cancellation MUST NOT trigger an automatic redirect loop.
 */
export function isUserCancelledPopupError(err: unknown): boolean {
  const code = extractFirebaseAuthErrorCode(err);
  return code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request';
}

/**
 * Popup errors that should automatically fall back to `signInWithRedirect`.
 * Limited to browser popup blocking (`auth/popup-blocked`) or restricted webviews
 * that do not support popup windows (`auth/operation-not-supported-in-this-environment`).
 */
export function shouldFallbackToRedirectError(err: unknown): boolean {
  const code = extractFirebaseAuthErrorCode(err);
  return (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment'
  );
}

/**
 * Produces a clear, user-facing message for Firebase Auth errors.
 */
export function formatGoogleAuthError(err: unknown, hostname = ''): string {
  const code = extractFirebaseAuthErrorCode(err);
  if (code === 'auth/unauthorized-domain') {
    const hostLabel = hostname || (typeof window !== 'undefined' ? window.location.hostname : 'this domain');
    return `Domain "${hostLabel}" is not authorized yet. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google Sign-In is not enabled yet. Enable Google under Firebase Console → Authentication → Sign-in method.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Sign-in popup was blocked by your browser. Allow pop-ups for this site and tap "Continue with Google" again.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google sign-in was cancelled. Click "Continue with Google" whenever you are ready to try again.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while contacting Google Sign-In. Check your internet connection and try again.';
  }
  if (code === 'auth/web-storage-unsupported') {
    return 'Browser storage or third-party cookies are blocked. Enable cookies/storage and try again.';
  }
  if (code.startsWith('auth/')) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    return `Google Sign-In error [${code}]${detail}`;
  }
  return err instanceof Error && err.message
    ? err.message
    : 'Google sign-in was cancelled or blocked.';
}

export interface AdaptiveSignInResult {
  method:
    | 'popup'
    | 'redirect'
    | 'redirect_fallback'
    | 'popup_blocked_cross_origin'
    | 'cancelled';
  fallbackErrorCode?: string;
  cancelledErrorCode?: string;
}

/**
 * Executes Google Sign-In using the resolved strategy:
 * - Popup-first on desktop AND on cross-origin mobile/Safari hosts (prevents Safari 16.1+ ITP
 *   third-party storage drops).
 * - When `allowRedirectFallback` is true (same-origin auth helper verified or localhost),
 *   falls back to `signInWithRedirect` on `auth/popup-blocked` or
 *   `auth/operation-not-supported-in-this-environment`.
 * - When `allowRedirectFallback` is false (uncertified cross-origin host), NEVER falls back
 *   to an incompatible cross-origin Safari/iOS redirect — returns `popup_blocked_cross_origin`
 *   so the UI can display a clear recoverable sign-in message.
 * - Handles intentional user cancellation (`auth/popup-closed-by-user`) cleanly as cancellation
 *   instead of looping into a full-page redirect.
 */
export async function executeGoogleSignIn(params: {
  useRedirect: boolean;
  allowRedirectFallback?: boolean;
  signInWithPopupFn: () => Promise<unknown>;
  signInWithRedirectFn: () => Promise<unknown>;
}): Promise<AdaptiveSignInResult> {
  if (params.useRedirect) {
    await params.signInWithRedirectFn();
    return { method: 'redirect' };
  }

  try {
    await params.signInWithPopupFn();
    return { method: 'popup' };
  } catch (err) {
    if (isUserCancelledPopupError(err)) {
      return {
        method: 'cancelled',
        cancelledErrorCode: extractFirebaseAuthErrorCode(err),
      };
    }
    if (shouldFallbackToRedirectError(err)) {
      const code = extractFirebaseAuthErrorCode(err);
      if (params.allowRedirectFallback === false) {
        return {
          method: 'popup_blocked_cross_origin',
          fallbackErrorCode: code,
        };
      }
      await params.signInWithRedirectFn();
      return { method: 'redirect_fallback', fallbackErrorCode: code };
    }
    throw err;
  }
}

export const PENDING_REDIRECT_STORAGE_KEY = 'karavali_google_redirect_pending';
export const DEFAULT_REDIRECT_RESULT_TIMEOUT_MS = 1500;
export const ACTIVE_REDIRECT_RESULT_TIMEOUT_MS = 8000;

export function markRedirectSignInPending(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(PENDING_REDIRECT_STORAGE_KEY, String(Date.now()));
    }
  } catch {
    // Ignore storage errors in restricted private browsing
  }
}

export function consumeRedirectSignInPending(): boolean {
  try {
    if (typeof sessionStorage === 'undefined') return false;
    const raw = sessionStorage.getItem(PENDING_REDIRECT_STORAGE_KEY);
    if (!raw) return false;
    sessionStorage.removeItem(PENDING_REDIRECT_STORAGE_KEY);
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < 10 * 60 * 1000;
  } catch {
    return false;
  }
}

export interface StartupRedirectOutcome<TUser = unknown> {
  user: TUser | null;
  tokenRefreshed: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  timedOut?: boolean;
}

/**
 * Resolves Firebase `getRedirectResult(auth)` on app startup before the unauthenticated
 * login gate renders, force-refreshing the returned user's ID token and surfacing any `auth/*` errors.
 *
 * Bounded by `timeoutMs` so offline or firewalled environments where Firebase's auth iframe
 * cannot respond never leave the user stuck on the Loading screen.
 */
export async function resolveStartupRedirectResult<
  TUser extends { getIdToken: (forceRefresh?: boolean) => Promise<string> },
>(
  getRedirectResultFn: () => Promise<{ user?: TUser | null } | null>,
  hostname = '',
  timeoutMs = DEFAULT_REDIRECT_RESULT_TIMEOUT_MS,
): Promise<StartupRedirectOutcome<TUser>> {
  const TIMEOUT_SENTINEL = Symbol('redirect_timeout');
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    const redirectPromise = getRedirectResultFn();
    const raceTargets: Promise<unknown>[] = [redirectPromise];

    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      raceTargets.push(
        new Promise<typeof TIMEOUT_SENTINEL>((resolve) => {
          timer = setTimeout(() => resolve(TIMEOUT_SENTINEL), timeoutMs);
        }),
      );
    }

    const settled = await Promise.race(raceTargets);
    if (settled === TIMEOUT_SENTINEL) {
      // Prevent unhandled rejection if the underlying redirect call fails later
      void redirectPromise.catch(() => {});
      return {
        user: null,
        tokenRefreshed: false,
        errorCode: null,
        errorMessage: null,
        timedOut: true,
      };
    }

    const result = settled as { user?: TUser | null } | null;
    if (result?.user) {
      await result.user.getIdToken(true);
      return {
        user: result.user,
        tokenRefreshed: true,
        errorCode: null,
        errorMessage: null,
      };
    }
    return {
      user: null,
      tokenRefreshed: false,
      errorCode: null,
      errorMessage: null,
    };
  } catch (err) {
    const code = extractFirebaseAuthErrorCode(err);
    return {
      user: null,
      tokenRefreshed: false,
      errorCode: code || 'auth/redirect-error',
      errorMessage: formatGoogleAuthError(err, hostname),
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Explicit Authentication & Authorisation state machine.
 *
 * Non-negotiable invariant:
 * - A valid signed-in Firebase Authentication user is NEVER mapped back to `signed_out`
 *   (the landing/login page) merely because their profile is loading, pending approval,
 *   suspended, rejected, missing, or hit a temporary Firestore/network error.
 */
export type AuthAccountState =
  | 'initializing'
  | 'signed_out'
  | 'authenticating'
  | 'loading_profile'
  | 'authorized_admin'
  | 'authorized_salesman'
  | 'pending_approval'
  | 'suspended'
  | 'rejected'
  | 'profile_missing'
  | 'access_denied'
  | 'recoverable_error';

export interface AuthAccountStateInput {
  authReady: boolean;
  authMode: 'firebase' | 'preview' | null;
  signingIn: boolean;
  hasFirebaseUser: boolean;
  profileLoading: boolean;
  profileError: {
    code: string;
    missingProfile?: boolean;
  } | null;
  currentUser: {
    role: 'admin' | 'salesman' | 'pending';
    active: boolean;
    accountStatus?: 'pending_approval' | 'active' | 'suspended' | 'rejected';
  } | null;
  provisioningDiagnosis: {
    resolvedRole: 'admin' | 'salesman' | 'unprovisioned';
    issues: ReadonlyArray<{ code: string }>;
  } | null;
}

export function resolveAuthAccountState(input: AuthAccountStateInput): AuthAccountState {
  // Preview mode is local-only and immediately enters the workspace
  if (input.authMode === 'preview' && input.currentUser) {
    return input.currentUser.role === 'admin' ? 'authorized_admin' : 'authorized_salesman';
  }

  // Wait for startup auth & redirect resolution before rendering unauthenticated login gate
  if (!input.authReady && !input.hasFirebaseUser && !input.authMode) {
    return 'initializing';
  }

  // No signed-in Firebase Auth user
  if (!input.hasFirebaseUser) {
    return input.signingIn ? 'authenticating' : 'signed_out';
  }

  // Authenticated with Firebase Auth — NEVER bounce back to `signed_out` below this point!
  if (input.profileLoading) {
    return 'loading_profile';
  }

  if (input.profileError) {
    return input.profileError.missingProfile ? 'profile_missing' : 'recoverable_error';
  }

  if (!input.currentUser) {
    return 'profile_missing';
  }

  if (input.provisioningDiagnosis && input.provisioningDiagnosis.resolvedRole === 'unprovisioned') {
    const hasBlockingIssue = input.provisioningDiagnosis.issues.some(
      (i) => i.code !== 'inactive_user_profile',
    );
    if (hasBlockingIssue) {
      return 'access_denied';
    }
  }

  if (input.currentUser.role === 'pending') {
    if (input.currentUser.accountStatus === 'rejected') {
      return 'rejected';
    }
    if (input.currentUser.accountStatus === 'suspended') {
      return 'suspended';
    }
    return 'pending_approval';
  }

  if (input.currentUser.role === 'admin') {
    if (!input.currentUser.active || input.currentUser.accountStatus === 'suspended') {
      return 'suspended';
    }
    return 'authorized_admin';
  }

  if (input.currentUser.active && (!input.currentUser.accountStatus || input.currentUser.accountStatus === 'active')) {
    return 'authorized_salesman';
  }

  if (input.currentUser.accountStatus === 'rejected') {
    return 'rejected';
  }
  if (input.currentUser.accountStatus === 'suspended') {
    return 'suspended';
  }
  return 'pending_approval';
}

/**
 * Extracts a Firestore error code (e.g. `permission-denied`) from an unknown thrown value.
 */
export function extractFirestoreErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const raw = (err as { code?: unknown }).code;
    if (typeof raw === 'string') return raw.trim().toLowerCase();
  }
  return '';
}

/**
 * Executes a primary Firestore write (carrying extended Phase 5.12 fields like `accountStatus`)
 * and, if live Firestore Rules still run the older Phase 5.10 strict field allowlist and reject
 * the extended payload with `permission-denied`, automatically retries using the minimal
 * Phase 5.10-compatible payload so new Google sign-ins and Team approvals never silently break.
 */
export async function writeWithLegacySchemaFallback<T = void>(
  primaryWrite: () => Promise<T>,
  legacyFallbackWrite: () => Promise<T>,
): Promise<{ usedLegacyFallback: boolean; result: T }> {
  try {
    const result = await primaryWrite();
    return { usedLegacyFallback: false, result };
  } catch (err) {
    const code = extractFirestoreErrorCode(err);
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const isPermissionDenied =
      code === 'permission-denied' ||
      code === 'firestore/permission-denied' ||
      msg.includes('missing or insufficient permissions');
    if (!isPermissionDenied) {
      throw err;
    }
    const result = await legacyFallbackWrite();
    return { usedLegacyFallback: true, result };
  }
}

/**
 * Formats an ISO timestamp string into a concise, readable registration date for Team Management.
 */
export function formatRegistrationDate(iso?: string | null): string | null {
  if (!iso || typeof iso !== 'string') return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export interface SingleFlightRefreshOutcome<T = string> {
  status: 'refreshed' | 'cooldown_skipped' | 'stale_uid_cancelled';
  uid: string;
  value: T | null;
}

/**
 * Pure, unit-testable per-UID single-flight token refresher with cooldown and
 * account-switch cancellation.
 *
 * Prevents mobile `visibilitychange` / `pageshow` bursts and concurrent 401 retries
 * from launching overlapping refresh loops or letting an old UID's refresh complete
 * after the user switched accounts.
 */
export function createSingleFlightTokenRefresher<T = string>(options?: {
  minCooldownMs?: number;
  nowFn?: () => number;
}) {
  const minCooldownMs = options?.minCooldownMs ?? 15_000;
  const nowFn = options?.nowFn ?? (() => Date.now());
  const inFlightByUid = new Map<string, Promise<SingleFlightRefreshOutcome<T>>>();
  const lastCompletedAtByUid = new Map<string, number>();

  return {
    run(params: {
      uid: string;
      getActiveUid: () => string | null;
      respectCooldown?: boolean;
      refreshFn: () => Promise<T>;
    }): Promise<SingleFlightRefreshOutcome<T>> {
      const { uid, getActiveUid, refreshFn } = params;
      if (!uid || getActiveUid() !== uid) {
        return Promise.resolve({ status: 'stale_uid_cancelled', uid, value: null });
      }

      const existing = inFlightByUid.get(uid);
      if (existing) {
        return existing;
      }

      if (params.respectCooldown) {
        const lastAt = lastCompletedAtByUid.get(uid);
        if (lastAt !== undefined && nowFn() - lastAt < minCooldownMs) {
          return Promise.resolve({ status: 'cooldown_skipped', uid, value: null });
        }
      }

      const promise = (async (): Promise<SingleFlightRefreshOutcome<T>> => {
        try {
          const val = await refreshFn();
          if (getActiveUid() !== uid) {
            return { status: 'stale_uid_cancelled', uid, value: null };
          }
          lastCompletedAtByUid.set(uid, nowFn());
          return { status: 'refreshed', uid, value: val };
        } finally {
          inFlightByUid.delete(uid);
        }
      })();

      inFlightByUid.set(uid, promise);
      return promise;
    },
    clearForUid(uid?: string): void {
      if (uid) {
        inFlightByUid.delete(uid);
        lastCompletedAtByUid.delete(uid);
      } else {
        inFlightByUid.clear();
        lastCompletedAtByUid.clear();
      }
    },
  };
}


