/**
 * Reproducible dynamic-port Firebase Auth + Firestore Emulator suite runner (Phase 5.6).
 *
 * - Supports `--auth-only` mode: runs the REAL Firebase Auth Emulator (`demo-karavali-feild`)
 *   without requiring Java (Auth Emulator runs natively on Node.js!).
 * - Full Firestore Emulator mode requires JDK 25+ (`MIN_JAVA_MAJOR = 25`); exits cleanly with
 *   exit code 2 (`BLOCKED (NO_JAVA)`) when JDK 25+ is absent.
 * - Never modifies tracked `firebase.json` — writes a temporary `firebase.emulator.<pid>.tmp.json`
 *   on verified free local ports (explicitly avoiding 8080 where proxies like nginx may bind).
 * - Full mode runs all isolated verification suites sequentially against `demo-karavali-feild` only:
 *     1. Auth Emulator token & RBAC suite (`tests/emulator/auth.emulator.test.mjs`)
 *     2. Rules Emulator suite (`firestore.rules.test.mjs`)
 *     3. Multi-Admin, Multi-Salesman & Org Isolation suite (`tests/emulator/multiAdminPhase59.test.mjs`)
 *     4. Business Firestore integration/transaction tests (`tests/emulator/firestore.business.integration.test.mjs`)
 *     5. Trusted Server Auth + Firestore Emulator E2E suite (`tests/emulator/trusted.server.e2e.test.mjs`)
 *     6. JSON backup/restore drill (`scripts/backup-restore-drill.mjs`)
 *     7. Native `--export-on-exit` 28-collection drill (`scripts/full-emulator-export-import-drill.mjs`)
 *     8. Native `--import` & verify 28-collection drill (`scripts/full-emulator-export-import-drill.mjs`)
 *
 * Never targets `karavali-feild`, `karavali-feild-route`, or `kinetic-surface-v4flp`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ALLOWED_EMULATOR_PROJECT_ID } from './check-emulator-env.mjs';

const MIN_JAVA_MAJOR = 25;
const PREFERRED_FIRESTORE_PORTS = [8085, 8086, 8088, 8090, 8180, 8280, 8380];
const PREFERRED_AUTH_PORTS = [9099, 9101, 9105, 9109, 9199];

function detectJava() {
  const res = spawnSync('java', ['-version'], { encoding: 'utf8' });
  if (res.error || res.status !== 0) {
    return { available: false, reason: 'NO_JAVA', raw: '' };
  }
  const combined = `${res.stderr || ''}\n${res.stdout || ''}`.trim();
  const match = /version\s+"(\d+)(?:\.(\d+))?/.exec(combined);
  if (!match) {
    return { available: false, reason: 'JAVA_VERSION_UNPARSEABLE', raw: combined };
  }
  const major = Number(match[1]) === 1 ? Number(match[2] || 0) : Number(match[1]);
  if (!Number.isInteger(major) || major < MIN_JAVA_MAJOR) {
    return {
      available: false,
      reason: `JAVA_TOO_OLD (found ${major}, need JDK ${MIN_JAVA_MAJOR}+)`,
      raw: combined,
    };
  }
  return { available: true, major, raw: combined.split('\n')[0] };
}

function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen(port, host, () => {
      server.close(() => resolve(true));
    });
  });
}

async function pickFreePort(preferred, exclude = new Set([8080])) {
  for (const port of preferred) {
    if (exclude.has(port)) continue;
    if (await isPortFree(port)) return port;
  }
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close(() => {
        if (port && !exclude.has(port)) resolve(port);
        else reject(new Error('Could not allocate an ephemeral free port.'));
      });
    });
  });
}

function runStep(label, command, args, env) {
  console.log(`\n=== [RUN] ${label} ===`);
  const res = spawnSync(command, args, { stdio: 'inherit', env });
  if (res.error) {
    throw new Error(`${label} failed to launch: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status}`);
  }
}

async function main() {
  const authOnly = process.argv.includes('--auth-only');
  const baseEnv = {
    ...process.env,
    EMO_PROJECT_ID: ALLOWED_EMULATOR_PROJECT_ID,
    KARAVALI_EMULATOR_PROJECT_ID: ALLOWED_EMULATOR_PROJECT_ID,
    GCLOUD_PROJECT: ALLOWED_EMULATOR_PROJECT_ID,
  };

  if (authOnly) {
    const authPort = await pickFreePort(PREFERRED_AUTH_PORTS);
    const tmpConfig = path.resolve(process.cwd(), `firebase.auth-emulator.${process.pid}.tmp.json`);
    const configPayload = {
      emulators: {
        auth: {
          host: '127.0.0.1',
          port: authPort,
        },
        singleProjectMode: true,
      },
    };
    await fs.writeFile(tmpConfig, JSON.stringify(configPayload, null, 2), 'utf8');
    try {
      console.log(`Running Auth-Emulator-only suite on 127.0.0.1:${authPort} (project: ${ALLOWED_EMULATOR_PROJECT_ID})`);
      runStep(
        'Auth Emulator Token Verification & Express API Suite',
        'npx',
        [
          'firebase', 'emulators:exec',
          '--config', tmpConfig,
          '--only', 'auth',
          '--project', ALLOWED_EMULATOR_PROJECT_ID,
          'node scripts/check-emulator-env.mjs --auth-only && npx tsx --test tests/emulator/auth.emulator.test.mjs',
        ],
        baseEnv,
      );
      console.log('\nAUTH_EMULATOR_SUITE_PASS');
    } finally {
      await fs.rm(tmpConfig, { force: true });
    }
    return;
  }

  const java = detectJava();
  if (!java.available) {
    console.log(
      JSON.stringify(
        {
          status: 'BLOCKED (NO_JAVA)',
          reason: java.reason,
          minJavaMajor: MIN_JAVA_MAJOR,
          projectId: ALLOWED_EMULATOR_PROJECT_ID,
          authEmulatorStandalone: 'AVAILABLE via `node scripts/run-emulator-suite.mjs --auth-only` (does not require Java)',
          rulesEmulator: 'BLOCKED (NO_JAVA — requires JDK 25+)',
          multiAdminPhase510Emulator: 'BLOCKED (NO_JAVA — requires JDK 25+)',
          businessTransactionEmulator: 'BLOCKED (NO_JAVA — requires JDK 25+)',
          trustedServerFirestoreE2E: 'BLOCKED (NO_JAVA — requires JDK 25+)',
          jsonBackupRestoreDrill: 'BLOCKED (NO_JAVA — requires JDK 25+)',
          nativeExportImport28ColDrill: 'BLOCKED (NO_JAVA — requires JDK 25+)',
          hint: 'Install Temurin/OpenJDK 25+ locally (or run GitHub Actions CI) and re-run `node scripts/run-emulator-suite.mjs`.',
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  const firestorePort = await pickFreePort(PREFERRED_FIRESTORE_PORTS);
  const authPort = await pickFreePort(PREFERRED_AUTH_PORTS, new Set([8080, firestorePort]));
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'karavali-emu-suite-'));
  const tmpConfig = path.resolve(process.cwd(), `firebase.emulator.${process.pid}.tmp.json`);
  const exportDir = path.join(tmpDir, 'native-export');
  const expectedJson = path.join(tmpDir, 'expected-28.json');

  const configPayload = {
    firestore: {
      rules: 'firestore.rules',
      indexes: 'firestore.indexes.json',
    },
    emulators: {
      auth: {
        host: '127.0.0.1',
        port: authPort,
      },
      firestore: {
        host: '127.0.0.1',
        port: firestorePort,
      },
      singleProjectMode: true,
    },
  };

  await fs.writeFile(tmpConfig, JSON.stringify(configPayload, null, 2), 'utf8');

  try {
    console.log(
      `Using ${java.raw} on dynamic free ports Auth=127.0.0.1:${authPort}, Firestore=127.0.0.1:${firestorePort} (project: ${ALLOWED_EMULATOR_PROJECT_ID})`,
    );

    runStep(
      '1/9 Auth Emulator Token Verification & Express API Suite',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'auth',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        'node scripts/check-emulator-env.mjs --auth-only && npx tsx --test tests/emulator/auth.emulator.test.mjs',
      ],
      baseEnv,
    );

    runStep(
      '2/9 Rules Emulator Suite',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'firestore',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        'node scripts/check-emulator-env.mjs && node --test firestore.rules.test.mjs',
      ],
      baseEnv,
    );

    runStep(
      '3/9 Multi-Admin, Multi-Salesman & Org Isolation Emulator Suite',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'firestore',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        'node scripts/check-emulator-env.mjs && node --test tests/emulator/multiAdminPhase59.test.mjs',
      ],
      baseEnv,
    );

    runStep(
      '4/9 Business Firestore Integration & Transaction Suite',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'firestore',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        'node scripts/check-emulator-env.mjs && npx tsx --test tests/emulator/firestore.business.integration.test.mjs',
      ],
      baseEnv,
    );

    runStep(
      '5/9 Trusted Server Auth + Firestore Emulator E2E Suite',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'auth,firestore',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        'node scripts/check-emulator-env.mjs && npx tsx --test tests/emulator/trusted.server.e2e.test.mjs',
      ],
      {
        ...baseEnv,
        KARAVALI_TRUSTED_POST_MODE: 'emulator',
      },
    );

    runStep(
      '6/9 Phase 5.12.2 Real Firestore Transactions, Concurrency & Idempotency Suite',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'auth,firestore',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        'node scripts/check-emulator-env.mjs && npx tsx --test tests/emulator/phase5122.firestore.integration.test.mjs',
      ],
      {
        ...baseEnv,
        KARAVALI_TRUSTED_POST_MODE: 'emulator',
      },
    );

    runStep(
      '7/9 JSON Backup/Restore Drill (18 Business Collections)',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'firestore',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        'node scripts/check-emulator-env.mjs && npx tsx scripts/backup-restore-drill.mjs',
      ],
      baseEnv,
    );

    runStep(
      '8/9 Native Export Drill (All 28 Collections)',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'firestore',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        '--export-on-exit', exportDir,
        `node scripts/check-emulator-env.mjs && npx tsx scripts/full-emulator-export-import-drill.mjs --phase=seed --expected=${JSON.stringify(expectedJson)}`,
      ],
      baseEnv,
    );

    runStep(
      '9/9 Native Import & Verify Drill (All 28 Collections)',
      'npx',
      [
        'firebase', 'emulators:exec',
        '--config', tmpConfig,
        '--only', 'firestore',
        '--project', ALLOWED_EMULATOR_PROJECT_ID,
        '--import', exportDir,
        `node scripts/check-emulator-env.mjs && npx tsx scripts/full-emulator-export-import-drill.mjs --phase=verify --expected=${JSON.stringify(expectedJson)}`,
      ],
      baseEnv,
    );

    console.log('\nEMULATOR_SUITE_ALL_PASS');
  } finally {
    await fs.rm(tmpConfig, { force: true });
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
