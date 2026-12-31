import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import { firebaseConfig } from '../firebase';
import {
  ALLOWED_EMULATOR_PROJECT_ID,
  evaluateTrustedServerEnv,
  FORBIDDEN_PROJECT_ID,
  PRODUCTION_PROJECT_ID,
} from '../server/firebaseAdmin';
import {
  buildAllowedOriginSet,
  createTrustedApiApp,
  isAllowedOrigin,
} from '../server/trustedApp';
import {
  FORBIDDEN_FIREBASE_PROJECT_ID,
  TARGET_FIREBASE_PROJECT_ID,
} from './businessEnv';
import {
  FORBIDDEN_PROJECT_IDS as EMO_FORBIDDEN_PROJECT_IDS,
  resolveSafeEmulatorProjectId,
} from '../../scripts/check-emulator-env.mjs';

async function startTestApp(app: ReturnType<typeof createTrustedApiApp>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Phase 5.8 Firebase Project Identity: single browser config uses karavali-feild-route and blocks forbidden projects', () => {
  assert.equal(firebaseConfig.projectId, 'karavali-feild-route');
  assert.equal(firebaseConfig.authDomain, 'karavali-feild-route.firebaseapp.com');
  assert.equal(firebaseConfig.storageBucket, 'karavali-feild-route.firebasestorage.app');
  assert.equal(TARGET_FIREBASE_PROJECT_ID, 'karavali-feild-route');
  assert.equal(PRODUCTION_PROJECT_ID, 'karavali-feild-route');
  assert.equal(FORBIDDEN_FIREBASE_PROJECT_ID, 'kinetic-surface-v4flp');
  assert.equal(FORBIDDEN_PROJECT_ID, 'kinetic-surface-v4flp');
  assert.equal(ALLOWED_EMULATOR_PROJECT_ID, 'demo-karavali-feild');
});

test('Phase 5.8 Emulator Safety Guard: strictly allows demo-karavali-feild and aborts on live or forbidden projects', () => {
  assert.equal(EMO_FORBIDDEN_PROJECT_IDS.has('karavali-feild'), true);
  assert.equal(EMO_FORBIDDEN_PROJECT_IDS.has('karavali-feild-route'), true);
  assert.equal(EMO_FORBIDDEN_PROJECT_IDS.has('kinetic-surface-v4flp'), true);

  assert.equal(
    resolveSafeEmulatorProjectId({
      EMO_PROJECT_ID: 'demo-karavali-feild',
      KARAVALI_EMULATOR_PROJECT_ID: 'demo-karavali-feild',
    }),
    'demo-karavali-feild',
  );

  for (const blocked of ['karavali-feild', 'karavali-feild-route', 'kinetic-surface-v4flp']) {
    assert.throws(
      () => resolveSafeEmulatorProjectId({ KARAVALI_EMULATOR_PROJECT_ID: blocked }),
      /BLOCKED:/,
    );
    assert.throws(
      () => resolveSafeEmulatorProjectId({ EMO_PROJECT_ID: blocked }),
      /BLOCKED:/,
    );
  }
});

test('Phase 5.8 Trusted Server Env Guard: blocks both karavali-feild-route and legacy karavali-feild plus live_disabled', () => {
  for (const prodId of ['karavali-feild-route', 'karavali-feild']) {
    const res = evaluateTrustedServerEnv({
      KARAVALI_TRUSTED_POST_MODE: 'emulator',
      KARAVALI_EMULATOR_PROJECT_ID: prodId,
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    });
    assert.equal(res.enabled, false);
    assert.equal(res.reasonCode, 'PRODUCTION_PROJECT_BLOCKED');
  }

  const liveDisabled = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'live_disabled',
    KARAVALI_EMULATOR_PROJECT_ID: 'demo-karavali-feild',
  });
  assert.equal(liveDisabled.enabled, false);
  assert.equal(liveDisabled.reasonCode, 'MODE_NOT_ENABLED');
});

test('Phase 5.8 Origin Allowlist: allows published hostnames and blocks untrusted origins even with spoofed Host headers', async () => {
  assert.equal(isAllowedOrigin('https://karavali-field-route.ai.studio', {}), true);
  assert.equal(
    isAllowedOrigin('https://karavali-field-route-256194139872.asia-southeast1.run.app', {}),
    true,
  );
  assert.equal(isAllowedOrigin('http://127.0.0.1:3000', {}), true);
  assert.equal(isAllowedOrigin('https://evil.example', {}), false);

  // Wildcard in ALLOWED_ORIGINS must never be accepted
  const setWithWildcard = buildAllowedOriginSet({ ALLOWED_ORIGINS: '*, https://staging.example.com' });
  assert.equal(setWithWildcard.has('*'), false);
  assert.equal(setWithWildcard.has('https://staging.example.com'), true);
  assert.equal(isAllowedOrigin('https://evil.example', { ALLOWED_ORIGINS: '*' }), false);

  const app = createTrustedApiApp({
    env: { KARAVALI_TRUSTED_POST_MODE: 'live_disabled' },
  });
  const srv = await startTestApp(app);
  try {
    // Allowed primary published origin succeeds
    const okResp = await fetch(`${srv.baseUrl}/api/health`, {
      headers: { Origin: 'https://karavali-field-route.ai.studio' },
    });
    assert.equal(okResp.status, 200);

    // Spoofed X-Forwarded-Host matching untrusted Origin MUST still be rejected with 403
    const spoofResp = await fetch(`${srv.baseUrl}/api/health`, {
      headers: {
        Origin: 'https://evil.example',
        'X-Forwarded-Host': 'evil.example',
      },
    });
    assert.equal(spoofResp.status, 403);
    const spoofJson = (await spoofResp.json()) as { code?: string };
    assert.equal(spoofJson.code, 'ORIGIN_NOT_ALLOWED');
  } finally {
    await srv.close();
  }
});

test('Phase 5.8 Health & Readiness Endpoints: /healthz, /readyz, and /api/health report honest states without leaking secrets', async () => {
  let frontendBuilt = true;
  const app = createTrustedApiApp({
    env: { KARAVALI_TRUSTED_POST_MODE: 'live_disabled' },
    isFrontendReady: () => frontendBuilt,
  });
  const srv = await startTestApp(app);
  try {
    const healthz = await fetch(`${srv.baseUrl}/healthz`);
    assert.equal(healthz.status, 200);
    const healthzBody = (await healthz.json()) as Record<string, unknown>;
    assert.deepEqual(healthzBody, { ok: true, status: 'alive' });

    const readyz = await fetch(`${srv.baseUrl}/readyz`);
    assert.equal(readyz.status, 200);
    const readyzBody = (await readyz.json()) as Record<string, unknown>;
    assert.equal(readyzBody.ok, true);
    assert.equal(readyzBody.frontendReady, true);
    assert.equal(readyzBody.businessTrustedPostingReady, false);
    assert.equal(readyzBody.trustedPostingMode, 'disabled');
    assert.equal('projectId' in readyzBody, false);

    // When frontend bundle is unavailable, /readyz reports 503
    frontendBuilt = false;
    const notReady = await fetch(`${srv.baseUrl}/readyz`);
    assert.equal(notReady.status, 503);
    const notReadyBody = (await notReady.json()) as Record<string, unknown>;
    assert.equal(notReadyBody.ok, false);
    assert.equal(notReadyBody.status, 'not_ready');
  } finally {
    await srv.close();
  }
});
