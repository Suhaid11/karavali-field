import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeGoogleSignIn,
  extractFirebaseAuthErrorCode,
  formatGoogleAuthError,
  formatRegistrationDate,
  isUserCancelledPopupError,
  resolveAuthAccountState,
  resolveStartupRedirectResult,
  shouldFallbackToRedirectError,
  shouldUseRedirectAuth,
  writeWithLegacySchemaFallback,
} from './authFlow.ts';

test('shouldUseRedirectAuth selects redirect on mobile UA, coarse pointer, or narrow viewport, and popup on desktop', () => {
  // Desktop fine pointer + wide viewport + desktop UA -> popup
  assert.equal(
    shouldUseRedirectAuth({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      innerWidth: 1440,
      matchMedia: () => ({ matches: false }),
    }),
    false,
  );

  // Android mobile UA -> redirect
  assert.equal(
    shouldUseRedirectAuth({
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      innerWidth: 1024,
      matchMedia: () => ({ matches: false }),
    }),
    true,
  );

  // iOS iPhone/iPad UA -> redirect
  assert.equal(
    shouldUseRedirectAuth({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      innerWidth: 390,
      matchMedia: () => ({ matches: true }),
    }),
    true,
  );

  // Touch / coarse pointer even with desktop UA (e.g. iPadOS desktop-class Safari) -> redirect
  assert.equal(
    shouldUseRedirectAuth({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
      innerWidth: 1024,
      matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }),
    }),
    true,
  );

  // Narrow viewport <= 768px -> redirect
  assert.equal(
    shouldUseRedirectAuth({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      innerWidth: 768,
      matchMedia: () => ({ matches: false }),
    }),
    true,
  );
});

test('executeGoogleSignIn uses redirect directly on mobile and popup on desktop', async () => {
  let popupCalls = 0;
  let redirectCalls = 0;

  const mobileRes = await executeGoogleSignIn({
    useRedirect: true,
    signInWithPopupFn: async () => {
      popupCalls += 1;
    },
    signInWithRedirectFn: async () => {
      redirectCalls += 1;
    },
  });
  assert.deepEqual(mobileRes, { method: 'redirect' });
  assert.equal(popupCalls, 0);
  assert.equal(redirectCalls, 1);

  const desktopRes = await executeGoogleSignIn({
    useRedirect: false,
    signInWithPopupFn: async () => {
      popupCalls += 1;
    },
    signInWithRedirectFn: async () => {
      redirectCalls += 1;
    },
  });
  assert.deepEqual(desktopRes, { method: 'popup' });
  assert.equal(popupCalls, 1);
  assert.equal(redirectCalls, 1);
});

test('executeGoogleSignIn falls back to signInWithRedirect ONLY on auth/popup-blocked and handles user cancellation cleanly', async () => {
  // Popup blocked -> redirect fallback
  let blockedRedirectCalls = 0;
  const blockedRes = await executeGoogleSignIn({
    useRedirect: false,
    signInWithPopupFn: async () => {
      const err = new Error('Popup blocked') as Error & { code: string };
      err.code = 'auth/popup-blocked';
      throw err;
    },
    signInWithRedirectFn: async () => {
      blockedRedirectCalls += 1;
    },
  });
  assert.deepEqual(blockedRes, { method: 'redirect_fallback', fallbackErrorCode: 'auth/popup-blocked' });
  assert.equal(blockedRedirectCalls, 1);
  assert.equal(shouldFallbackToRedirectError({ code: 'auth/popup-blocked' }), true);

  // User intentionally closes popup -> MUST NOT redirect (zero redirect loop!)
  for (const cancelCode of ['auth/popup-closed-by-user', 'auth/cancelled-popup-request']) {
    let cancelRedirectCalls = 0;
    const cancelRes = await executeGoogleSignIn({
      useRedirect: false,
      signInWithPopupFn: async () => {
        const err = new Error('Popup closed') as Error & { code: string };
        err.code = cancelCode;
        throw err;
      },
      signInWithRedirectFn: async () => {
        cancelRedirectCalls += 1;
      },
    });
    assert.deepEqual(cancelRes, { method: 'cancelled', cancelledErrorCode: cancelCode });
    assert.equal(cancelRedirectCalls, 0);
    assert.equal(isUserCancelledPopupError({ code: cancelCode }), true);
    assert.equal(shouldFallbackToRedirectError({ code: cancelCode }), false);
  }

  // Non-popup errors (e.g. auth/unauthorized-domain) must rethrow instead of looping redirect
  let redirectCalls = 0;
  await assert.rejects(
    () =>
      executeGoogleSignIn({
        useRedirect: false,
        signInWithPopupFn: async () => {
          const err = new Error('Unauthorized domain') as Error & { code: string };
          err.code = 'auth/unauthorized-domain';
          throw err;
        },
        signInWithRedirectFn: async () => {
          redirectCalls += 1;
        },
      }),
    (err: unknown) => extractFirebaseAuthErrorCode(err) === 'auth/unauthorized-domain',
  );
  assert.equal(redirectCalls, 0);
});

test('resolveStartupRedirectResult captures returned Google credential, force-refreshes ID token, and surfaces auth/* errors', async () => {
  const tokenRefreshArgs: boolean[] = [];
  const fakeUser = {
    uid: 'admin-mobile-1',
    getIdToken: async (forceRefresh?: boolean) => {
      tokenRefreshArgs.push(Boolean(forceRefresh));
      return 'fresh-id-token';
    },
  };

  const okOutcome = await resolveStartupRedirectResult(
    async () => ({ user: fakeUser }),
    'karavali-field-route.ai.studio',
  );
  assert.equal(okOutcome.user?.uid, 'admin-mobile-1');
  assert.equal(okOutcome.tokenRefreshed, true);
  assert.equal(okOutcome.errorCode, null);
  assert.equal(okOutcome.errorMessage, null);
  assert.deepEqual(tokenRefreshArgs, [true]);

  // No pending redirect result
  const emptyOutcome = await resolveStartupRedirectResult(async () => null);
  assert.equal(emptyOutcome.user, null);
  assert.equal(emptyOutcome.tokenRefreshed, false);
  assert.equal(emptyOutcome.errorCode, null);

  // auth/unauthorized-domain error surfaced clearly
  const errOutcome = await resolveStartupRedirectResult(async () => {
    const err = new Error('Domain not authorized') as Error & { code: string };
    err.code = 'auth/unauthorized-domain';
    throw err;
  }, 'karavali-field-route.ai.studio');
  assert.equal(errOutcome.user, null);
  assert.equal(errOutcome.errorCode, 'auth/unauthorized-domain');
  assert.match(errOutcome.errorMessage ?? '', /karavali-field-route\.ai\.studio/);
  assert.match(
    formatGoogleAuthError({ code: 'auth/network-request-failed' }),
    /Network error/i,
  );

  // Stalled/unreachable auth iframe must time out cleanly instead of hanging Loading...
  const timedOutOutcome = await resolveStartupRedirectResult(
    () => new Promise(() => {}),
    'karavali-field-route.ai.studio',
    25,
  );
  assert.equal(timedOutOutcome.user, null);
  assert.equal(timedOutOutcome.errorCode, null);
  assert.equal(timedOutOutcome.timedOut, true);
});

test('resolveAuthAccountState enforces all 12 explicit auth/account states and NEVER bounces signed-in Firebase users to signed_out', () => {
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

  // 1. initializing
  assert.equal(
    resolveAuthAccountState({ ...base, authReady: false, authMode: null, hasFirebaseUser: false }),
    'initializing',
  );
  // 2. signed_out
  assert.equal(
    resolveAuthAccountState({ ...base, authMode: null, hasFirebaseUser: false }),
    'signed_out',
  );
  // 3. authenticating
  assert.equal(
    resolveAuthAccountState({ ...base, authMode: null, hasFirebaseUser: false, signingIn: true }),
    'authenticating',
  );
  // 4. loading_profile (authenticated user waiting on Firestore profile -> NEVER signed_out)
  assert.equal(
    resolveAuthAccountState({ ...base, profileLoading: true }),
    'loading_profile',
  );
  // 5. recoverable_error (temporary network/backend error -> NEVER signed_out)
  assert.equal(
    resolveAuthAccountState({ ...base, profileError: { code: 'OFFLINE_OR_UNAVAILABLE' } }),
    'recoverable_error',
  );
  // 6. profile_missing (Firestore rules rejected profile create -> NEVER signed_out)
  assert.equal(
    resolveAuthAccountState({
      ...base,
      profileError: { code: 'PERMISSION_DENIED', missingProfile: true },
    }),
    'profile_missing',
  );
  // 7. pending_approval
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'salesman', active: false, accountStatus: 'pending_approval' },
      provisioningDiagnosis: {
        resolvedRole: 'unprovisioned',
        issues: [{ code: 'inactive_user_profile' }],
      },
    }),
    'pending_approval',
  );
  // 8. suspended
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'salesman', active: false, accountStatus: 'suspended' },
      provisioningDiagnosis: {
        resolvedRole: 'unprovisioned',
        issues: [{ code: 'inactive_user_profile' }],
      },
    }),
    'suspended',
  );
  // 9. rejected
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'salesman', active: false, accountStatus: 'rejected' },
      provisioningDiagnosis: {
        resolvedRole: 'unprovisioned',
        issues: [{ code: 'inactive_user_profile' }],
      },
    }),
    'rejected',
  );
  // 10. access_denied (e.g. cross-org mismatch or missing admin claim)
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'admin', active: true, accountStatus: 'active' },
      provisioningDiagnosis: {
        resolvedRole: 'unprovisioned',
        issues: [{ code: 'organization_mismatch' }],
      },
    }),
    'access_denied',
  );
  // 11. authorized_admin
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'admin', active: true, accountStatus: 'active' },
      provisioningDiagnosis: { resolvedRole: 'admin', issues: [] },
    }),
    'authorized_admin',
  );
  // 12. authorized_salesman
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'salesman', active: true, accountStatus: 'active' },
      provisioningDiagnosis: { resolvedRole: 'salesman', issues: [] },
    }),
    'authorized_salesman',
  );
  // 13. Unassigned role: 'pending' NEVER resolves to authorized_salesman or authorized_admin (even if active flag corrupted)
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'pending', active: false, accountStatus: 'pending_approval' },
      provisioningDiagnosis: {
        resolvedRole: 'unprovisioned',
        issues: [{ code: 'inactive_user_profile' }],
      },
    }),
    'pending_approval',
  );
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'pending', active: true, accountStatus: 'active' },
      provisioningDiagnosis: { resolvedRole: 'unprovisioned', issues: [] },
    }),
    'pending_approval',
  );
  assert.equal(
    resolveAuthAccountState({
      ...base,
      currentUser: { role: 'pending', active: false, accountStatus: 'rejected' },
      provisioningDiagnosis: {
        resolvedRole: 'unprovisioned',
        issues: [{ code: 'inactive_user_profile' }],
      },
    }),
    'rejected',
  );
});

test('writeWithLegacySchemaFallback retries minimal schema ONLY on permission-denied and propagates network errors', async () => {
  // Primary succeeds -> no fallback
  let fallbackCalls = 0;
  const okRes = await writeWithLegacySchemaFallback(
    async () => 'primary-ok',
    async () => {
      fallbackCalls += 1;
      return 'fallback-ok';
    },
  );
  assert.deepEqual(okRes, { usedLegacyFallback: false, result: 'primary-ok' });
  assert.equal(fallbackCalls, 0);

  // Primary fails with permission-denied (Phase 5.10 live rules rejecting accountStatus) -> fallback succeeds!
  const fallbackRes = await writeWithLegacySchemaFallback(
    async () => {
      const err = new Error('Missing or insufficient permissions.') as Error & { code: string };
      err.code = 'permission-denied';
      throw err;
    },
    async () => {
      fallbackCalls += 1;
      return 'legacy-schema-ok';
    },
  );
  assert.deepEqual(fallbackRes, { usedLegacyFallback: true, result: 'legacy-schema-ok' });
  assert.equal(fallbackCalls, 1);

  // Network/unavailable error MUST propagate (no blind retry)
  await assert.rejects(
    () =>
      writeWithLegacySchemaFallback(
        async () => {
          const err = new Error('Client is offline') as Error & { code: string };
          err.code = 'unavailable';
          throw err;
        },
        async () => {
          fallbackCalls += 1;
          return 'should-not-run';
        },
      ),
    /Client is offline/,
  );
  assert.equal(fallbackCalls, 1);
});

test('formatRegistrationDate formats valid ISO dates and returns null for empty/invalid inputs', () => {
  assert.equal(formatRegistrationDate(undefined), null);
  assert.equal(formatRegistrationDate(''), null);
  assert.equal(formatRegistrationDate('not-a-date'), null);
  const formatted = formatRegistrationDate('2026-12-31T10:00:00.000Z');
  assert.ok(formatted && /2026/.test(formatted), `Expected 2026 in formatted date, got ${formatted}`);
});
