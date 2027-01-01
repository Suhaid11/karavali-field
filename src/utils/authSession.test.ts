/**
 * Automated Unit Tests — Incident A:
 * Persistent Firebase Authentication, iPhone/Safari Cross-Origin Sign-In Strategy,
 * Automatic Expired-Token Refresh Retry, Safe Auth Lifecycle Diagnostics, and
 * Authentication vs Authorisation State Machine Invariants.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';

import {
  clearAuthDiagnosticsForTests,
  getAuthDiagnosticsSummary,
  maskUidForDiagnostics,
  recordAuthLifecycleEvent,
  sanitizeDiagnosticDetail,
} from './authDiagnostics';
import {
  configureAuthPersistence,
  createSingleFlightTokenRefresher,
  executeGoogleSignIn,
  isCrossOriginAuthDomain,
  isSafariOrIosWebKit,
  resolveAuthAccountState,
  resolveGoogleSignInStrategy,
} from './authFlow';
import { executeAuthedJsonFetch, TrustedClientRequestError } from './trustedApiClient';
import { createFirebaseAuthHelperProxy } from '../server/authProxy';

test('configureAuthPersistence chooses browserLocalPersistence when available', async () => {
  let localCalls = 0;
  let sessionCalls = 0;
  const result = await configureAuthPersistence({
    setLocalPersistenceFn: async () => {
      localCalls += 1;
    },
    setSessionPersistenceFn: async () => {
      sessionCalls += 1;
    },
  });
  assert.equal(result.mode, 'local');
  assert.equal(result.fellBackToSession, false);
  assert.equal(result.errorCode, null);
  assert.equal(localCalls, 1);
  assert.equal(sessionCalls, 0);
});

test('configureAuthPersistence falls back deliberately to browserSessionPersistence when local storage fails (e.g. Safari Private Mode)', async () => {
  let sessionCalls = 0;
  const result = await configureAuthPersistence({
    setLocalPersistenceFn: async () => {
      const err = Object.assign(new Error('IndexedDB blocked in private mode'), {
        code: 'auth/web-storage-unsupported',
      });
      throw err;
    },
    setSessionPersistenceFn: async () => {
      sessionCalls += 1;
    },
  });
  assert.equal(result.mode, 'session');
  assert.equal(result.fellBackToSession, true);
  assert.equal(result.errorCode, 'auth/web-storage-unsupported');
  assert.equal(sessionCalls, 1);
});

test('configureAuthPersistence returns explicit failed status when both local and session storage fail (never silent in-memory)', async () => {
  const result = await configureAuthPersistence({
    setLocalPersistenceFn: async () => {
      throw Object.assign(new Error('Local blocked'), { code: 'auth/web-storage-unsupported' });
    },
    setSessionPersistenceFn: async () => {
      throw Object.assign(new Error('Session blocked'), { code: 'auth/web-storage-unsupported' });
    },
  });
  assert.equal(result.mode, 'failed');
  assert.equal(result.fellBackToSession, false);
  assert.equal(result.errorCode, 'auth/web-storage-unsupported');
  assert.match(result.errorMessage || '', /Fallback failed/);
});

test('resolveGoogleSignInStrategy selects popup-first on cross-origin iPhone Safari, iOS PWA, and cross-origin Android mobile', () => {
  const iphoneUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
  const androidChromeUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const desktopChromeUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  assert.equal(
    isCrossOriginAuthDomain('karavali-field-route.ai.studio', 'karavali-feild-route.firebaseapp.com'),
    true,
  );
  assert.equal(
    isCrossOriginAuthDomain('karavali-field-route.ai.studio', 'karavali-field-route.ai.studio'),
    false,
  );
  assert.equal(isCrossOriginAuthDomain('localhost', 'karavali-feild-route.firebaseapp.com'), false);
  assert.equal(isSafariOrIosWebKit(iphoneUa), true);
  assert.equal(isSafariOrIosWebKit(androidChromeUa), false);

  // Cross-origin iPhone Safari -> popup-first to avoid Safari 16.1+ ITP redirect storage loss
  const iphoneCrossOrigin = resolveGoogleSignInStrategy({
    userAgent: iphoneUa,
    innerWidth: 390,
    matchMedia: () => ({ matches: true }),
    hostname: 'karavali-field-route.ai.studio',
    authDomain: 'karavali-feild-route.firebaseapp.com',
  });
  assert.equal(iphoneCrossOrigin.useRedirect, false);
  assert.equal(iphoneCrossOrigin.reason, 'cross_origin_safari_ios_popup_first');
  assert.equal(iphoneCrossOrigin.crossOriginAuthDomain, true);

  // Cross-origin standalone PWA -> popup-first
  const pwaCrossOrigin = resolveGoogleSignInStrategy({
    userAgent: androidChromeUa,
    innerWidth: 390,
    hostname: 'karavali-field-route.ai.studio',
    authDomain: 'karavali-feild-route.firebaseapp.com',
    isStandalonePwa: true,
  });
  assert.equal(pwaCrossOrigin.useRedirect, false);
  assert.equal(pwaCrossOrigin.reason, 'cross_origin_safari_ios_popup_first');

  // Cross-origin Android mobile -> popup-first (avoids Chrome third-party storage partitioning)
  const androidCrossOrigin = resolveGoogleSignInStrategy({
    userAgent: androidChromeUa,
    innerWidth: 412,
    hostname: 'karavali-field-route.ai.studio',
    authDomain: 'karavali-feild-route.firebaseapp.com',
  });
  assert.equal(androidCrossOrigin.useRedirect, false);
  assert.equal(androidCrossOrigin.reason, 'cross_origin_mobile_popup_first');

  // Same-origin mobile (when reverse proxy authDomain === hostname) -> redirect safe
  const iphoneSameOrigin = resolveGoogleSignInStrategy({
    userAgent: iphoneUa,
    innerWidth: 390,
    hostname: 'karavali-field-route.ai.studio',
    authDomain: 'karavali-field-route.ai.studio',
  });
  assert.equal(iphoneSameOrigin.useRedirect, true);
  assert.equal(iphoneSameOrigin.reason, 'same_origin_mobile_redirect');

  // Desktop -> popup
  const desktop = resolveGoogleSignInStrategy({
    userAgent: desktopChromeUa,
    innerWidth: 1440,
    hostname: 'karavali-field-route.ai.studio',
    authDomain: 'karavali-feild-route.firebaseapp.com',
  });
  assert.equal(desktop.useRedirect, false);
  assert.equal(desktop.reason, 'desktop_popup');
});

test('executeGoogleSignIn falls back to redirect only on popup-blocked/unsupported, never on user cancel', async () => {
  let redirectCount = 0;

  // 1. User closes popup -> clean cancellation, zero redirect loop
  const cancelled = await executeGoogleSignIn({
    useRedirect: false,
    signInWithPopupFn: async () => {
      throw Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' });
    },
    signInWithRedirectFn: async () => {
      redirectCount += 1;
    },
  });
  assert.equal(cancelled.method, 'cancelled');
  assert.equal(redirectCount, 0);

  // 2. Browser blocks popup -> falls back to redirect
  const blocked = await executeGoogleSignIn({
    useRedirect: false,
    signInWithPopupFn: async () => {
      throw Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' });
    },
    signInWithRedirectFn: async () => {
      redirectCount += 1;
    },
  });
  assert.equal(blocked.method, 'redirect_fallback');
  assert.equal(blocked.fallbackErrorCode, 'auth/popup-blocked');
  assert.equal(redirectCount, 1);

  // 3. Restricted WebView does not support popups -> falls back to redirect
  const unsupported = await executeGoogleSignIn({
    useRedirect: false,
    signInWithPopupFn: async () => {
      throw Object.assign(new Error('unsupported'), {
        code: 'auth/operation-not-supported-in-this-environment',
      });
    },
    signInWithRedirectFn: async () => {
      redirectCount += 1;
    },
  });
  assert.equal(unsupported.method, 'redirect_fallback');
  assert.equal(unsupported.fallbackErrorCode, 'auth/operation-not-supported-in-this-environment');
  assert.equal(redirectCount, 2);
});

test('executeAuthedJsonFetch refreshes token once on 401 AUTH_TOKEN_EXPIRED and succeeds without signing out', async () => {
  clearAuthDiagnosticsForTests();
  const tokenCalls: boolean[] = [];
  let fetchCalls = 0;

  const data = await executeAuthedJsonFetch<{ ok: true; value: string }>({
    url: '/api/business/salesman/my-stock',
    uid: 'LcY7gh79nANU4wcKrQZENml',
    getToken: async (forceRefresh) => {
      tokenCalls.push(forceRefresh);
      return forceRefresh ? 'fresh-id-token-2' : 'expired-id-token-1';
    },
    fetchFn: async (_url, init) => {
      fetchCalls += 1;
      const authHeader = (init?.headers as Record<string, string>)?.Authorization || '';
      if (fetchCalls === 1) {
        assert.equal(authHeader, 'Bearer expired-id-token-1');
        return new Response(
          JSON.stringify({ ok: false, code: 'AUTH_TOKEN_EXPIRED', message: 'Expired token' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      assert.equal(authHeader, 'Bearer fresh-id-token-2');
      return new Response(JSON.stringify({ ok: true, value: 'synced' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  assert.equal(data.ok, true);
  assert.equal(data.value, 'synced');
  assert.deepEqual(tokenCalls, [false, true]);
  assert.equal(fetchCalls, 2);

  // Verify diagnostics recorded the refresh without leaking token strings
  const summary = getAuthDiagnosticsSummary();
  const serialized = JSON.stringify(summary);
  assert.equal(serialized.includes('expired-id-token-1'), false);
  assert.equal(serialized.includes('fresh-id-token-2'), false);
  assert.ok(summary.events.some((e) => e.event === 'token_refresh_started'));
  assert.ok(summary.events.some((e) => e.event === 'token_refresh_ok'));
});

test('executeAuthedJsonFetch does NOT retry on AUTH_TOKEN_REVOKED, 403, or 503', async () => {
  for (const scenario of [
    { status: 401, code: 'AUTH_TOKEN_REVOKED' },
    { status: 401, code: 'AUTH_USER_DISABLED' },
    { status: 403, code: 'USER_INACTIVE_OR_PENDING' },
    { status: 503, code: 'TRUSTED_POSTING_UNAVAILABLE' },
  ]) {
    let tokenCalls = 0;
    let fetchCalls = 0;
    await assert.rejects(
      () =>
        executeAuthedJsonFetch({
          url: '/api/business/trusted-post/commit',
          method: 'POST',
          body: { test: true },
          uid: 'uid_sm_123456',
          getToken: async () => {
            tokenCalls += 1;
            return 'token-val';
          },
          fetchFn: async () => {
            fetchCalls += 1;
            return new Response(
              JSON.stringify({ ok: false, code: scenario.code, message: 'Failed' }),
              { status: scenario.status, headers: { 'Content-Type': 'application/json' } },
            );
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof TrustedClientRequestError);
        assert.equal(err.status, scenario.status);
        assert.equal(err.code, scenario.code);
        return true;
      },
    );
    assert.equal(tokenCalls, 1, `Should not refresh token for ${scenario.code}`);
    assert.equal(fetchCalls, 1, `Should not retry request for ${scenario.code}`);
  }
});

test('authDiagnostics masks UIDs, strips secrets/JWTs/financial keys, and separates explicit sign-out from unexpected null drops', () => {
  clearAuthDiagnosticsForTests();

  assert.equal(maskUidForDiagnostics('LcY7gh79nANU4wcKrQZENml'), 'LcY7...Nml');
  assert.equal(maskUidForDiagnostics('abc12'), 'ab***');
  assert.equal(maskUidForDiagnostics(null), null);

  const sanitized = sanitizeDiagnosticDetail({
    status: 200,
    path: '/api/health',
    idToken: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig',
    refreshToken: 'secret-refresh',
    password: 'hidden',
    authorization: 'Bearer secret',
    cookie: 'sid=123',
    apiKey: 'AIzaSyFake',
    purchaseCostPaise: 9900,
    grandTotalPaise: 12500,
    note: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig',
    headerEcho: 'Bearer my-secret-jwt',
  });

  assert.equal(sanitized.status, 200);
  assert.equal(sanitized.path, '/api/health');
  assert.equal('idToken' in sanitized, false);
  assert.equal('refreshToken' in sanitized, false);
  assert.equal('password' in sanitized, false);
  assert.equal('authorization' in sanitized, false);
  assert.equal('cookie' in sanitized, false);
  assert.equal('apiKey' in sanitized, false);
  assert.equal('purchaseCostPaise' in sanitized, false);
  assert.equal('grandTotalPaise' in sanitized, false);
  assert.equal(sanitized.note, '[redacted]');
  assert.equal(sanitized.headerEcho, '[redacted]');

  recordAuthLifecycleEvent({
    event: 'auth_state_changed',
    uid: 'LcY7gh79nANU4wcKrQZENml',
    hasCurrentUser: true,
    persistenceMode: 'local',
    detail: { source: 'signed_in' },
  });
  recordAuthLifecycleEvent({
    event: 'auth_state_changed',
    uid: null,
    hasCurrentUser: false,
    detail: { source: 'unexpected_null_auth_state' },
  });
  recordAuthLifecycleEvent({
    event: 'explicit_signout',
    uid: 'LcY7gh79nANU4wcKrQZENml',
    hasCurrentUser: false,
    detail: { source: 'explicit:user_clicked_sign_out' },
  });

  const summary = getAuthDiagnosticsSummary();
  assert.equal(summary.unexpectedNullAuthCount, 1);
  assert.equal(summary.lastSignOutSource, 'explicit:user_clicked_sign_out');
  assert.ok(summary.lastSignOutAtIso);
});

test('resolveAuthAccountState never bounces any signed-in Firebase user back to signed_out', () => {
  const base = {
    authReady: true,
    authMode: 'firebase' as const,
    signingIn: false,
    hasFirebaseUser: true,
    profileLoading: false,
    profileError: null,
    currentUser: null,
    provisioningDiagnosis: null,
  };

  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'admin', active: true, accountStatus: 'active' },
    }),
    'authorized_admin',
  );
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'salesman', active: true, accountStatus: 'active' },
    }),
    'authorized_salesman',
  );
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'pending', active: false, accountStatus: 'pending_approval' },
    }),
    'pending_approval',
  );
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'salesman', active: false, accountStatus: 'suspended' },
    }),
    'suspended',
  );
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'pending', active: false, accountStatus: 'rejected' },
    }),
    'rejected',
  );
  assert.equal(
    resolveAuthAccountState({
      ...base,
      profileError: { code: 'missing-profile', missingProfile: true },
    }),
    'profile_missing',
  );
  assert.equal(
    resolveAuthAccountState({
      ...base,
      profileError: { code: 'unavailable' },
    }),
    'recoverable_error',
  );
});

test('Phase 5.12.2: cross-origin auth/popup-blocked does NOT trigger uncertified Safari/iOS cross-origin redirect fallback', async () => {
  let redirectCalls = 0;
  const result = await executeGoogleSignIn({
    useRedirect: false,
    allowRedirectFallback: false,
    signInWithPopupFn: async () => {
      throw Object.assign(new Error('Popup blocked by Safari'), { code: 'auth/popup-blocked' });
    },
    signInWithRedirectFn: async () => {
      redirectCalls += 1;
    },
  });
  assert.equal(result.method, 'popup_blocked_cross_origin');
  assert.equal(result.fallbackErrorCode, 'auth/popup-blocked');
  assert.equal(redirectCalls, 0);
});

test('Phase 5.12.2: createSingleFlightTokenRefresher enforces per-UID single-flight, cooldown suppression, and account-switch cancellation', async () => {
  let now = 1_000_000;
  let activeUid: string | null = 'uid_user_a';
  let refreshCalls = 0;

  const refresher = createSingleFlightTokenRefresher<string>({
    minCooldownMs: 15_000,
    nowFn: () => now,
  });

  // 1. Concurrent resume events for same UID coalesce into ONE refresh call
  const [c1, c2, c3] = await Promise.all([
    refresher.run({
      uid: 'uid_user_a',
      getActiveUid: () => activeUid,
      respectCooldown: true,
      refreshFn: async () => {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return 'tok_a_1';
      },
    }),
    refresher.run({
      uid: 'uid_user_a',
      getActiveUid: () => activeUid,
      respectCooldown: true,
      refreshFn: async () => {
        refreshCalls += 1;
        return 'tok_a_dup';
      },
    }),
    refresher.run({
      uid: 'uid_user_a',
      getActiveUid: () => activeUid,
      respectCooldown: true,
      refreshFn: async () => {
        refreshCalls += 1;
        return 'tok_a_dup2';
      },
    }),
  ]);
  assert.equal(refreshCalls, 1);
  assert.equal(c1.status, 'refreshed');
  assert.equal(c2.value, 'tok_a_1');
  assert.equal(c3.value, 'tok_a_1');

  // 2. Immediate repeat visibilitychange within 15s cooldown is suppressed
  now += 2_000;
  const cooled = await refresher.run({
    uid: 'uid_user_a',
    getActiveUid: () => activeUid,
    respectCooldown: true,
    refreshFn: async () => {
      refreshCalls += 1;
      return 'should_not_run';
    },
  });
  assert.equal(cooled.status, 'cooldown_skipped');
  assert.equal(refreshCalls, 1);

  // 3. After cooldown elapses, switching account mid-flight cancels stale UID result
  now += 20_000;
  const staleResult = await refresher.run({
    uid: 'uid_user_a',
    getActiveUid: () => activeUid,
    respectCooldown: true,
    refreshFn: async () => {
      refreshCalls += 1;
      activeUid = 'uid_user_b'; // Account switched mid-flight!
      return 'stale_token_for_a';
    },
  });
  assert.equal(staleResult.status, 'stale_uid_cancelled');
  assert.equal(staleResult.value, null);
});

test('Phase 5.12.2: executeAuthedJsonFetch aborts 401 refresh retry if active UID switches mid-flight', async () => {
  let activeUid: string | null = 'uid_user_a';
  let fetchCount = 0;

  await assert.rejects(
    () =>
      executeAuthedJsonFetch({
        url: '/api/business/salesman/catalog',
        uid: 'uid_user_a',
        getActiveUid: () => activeUid,
        getToken: async (forceRefresh) => {
          if (forceRefresh) {
            activeUid = 'uid_user_b'; // Switched account while refreshing
            return 'token_a_refreshed';
          }
          return 'token_a_expired';
        },
        fetchFn: async () => {
          fetchCount += 1;
          return new Response(
            JSON.stringify({ ok: false, code: 'AUTH_TOKEN_EXPIRED', message: 'Expired' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          );
        },
      }),
    (err: unknown) =>
      err instanceof TrustedClientRequestError && err.code === 'AUTH_ACCOUNT_CHANGED',
  );
  assert.equal(fetchCount, 1, 'Must NOT send retry request after active UID changed');
});

test('Phase 5.12.2: /__/auth reverse proxy preserves GET/POST, query strings, raw form bodies, and multi-value Set-Cookie headers', async () => {
  const captured: Array<{
    url: string;
    method: string;
    contentType: string;
    bodyText: string;
  }> = [];

  const mockUpstreamFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const rawBody = init?.body ? Buffer.from(init.body as Uint8Array).toString('utf8') : '';
    captured.push({
      url,
      method: init?.method || 'GET',
      contentType: headers['content-type'] || '',
      bodyText: rawBody,
    });
    const respHeaders = new Headers({
      'content-type': 'text/html; charset=utf-8',
      'x-auth-helper': 'ok',
    });
    respHeaders.append('set-cookie', 'a=1; Path=/__/auth; HttpOnly');
    respHeaders.append('set-cookie', 'b=2; Path=/__/auth; Secure');
    return new Response(`proxied:${init?.method}:${url}`, {
      status: 200,
      headers: respHeaders,
    });
  };

  const app = express();
  app.use(
    '/__/auth',
    createFirebaseAuthHelperProxy({
      upstreamOrigin: 'https://karavali-feild-route.firebaseapp.com',
      fetchFn: mockUpstreamFetch,
    }),
  );
  app.use(express.json());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // 1. GET with query string
    const getResp = await fetch(`${baseUrl}/__/auth/handler?apiKey=abc&mode=select`);
    assert.equal(getResp.status, 200);
    const getText = await getResp.text();
    assert.match(getText, /https:\/\/karavali-feild-route\.firebaseapp\.com\/__\/auth\/handler\?apiKey=abc&mode=select/);
    assert.equal(getResp.headers.get('x-auth-helper'), 'ok');
    const cookies = (getResp.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    assert.equal(cookies.length, 2, 'Both Set-Cookie headers must be preserved without overwriting');

    // 2. POST application/x-www-form-urlencoded raw body preserved unmodified
    const formPayload = 'state=xyz123&code=oauth_code_99';
    const postResp = await fetch(`${baseUrl}/__/auth/handler?providerId=google.com`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formPayload,
    });
    assert.equal(postResp.status, 200);
    assert.equal(captured[1].method, 'POST');
    assert.equal(captured[1].contentType, 'application/x-www-form-urlencoded');
    assert.equal(captured[1].bodyText, formPayload);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

