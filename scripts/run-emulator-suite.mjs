/**
 * Reproducible dynamic-port Firestore Emulator suite runner (Phase 5.4).
 *
 * - Verifies Java 21+ is installed; exits cleanly with exit code 2 (`BLOCKED (NO_JAVA)`) if unavailable.
 * - Never modifies tracked `firebase.json` — writes a temporary `firebase.emulator.tmp.json` on a verified
 *   free local port (explicitly avoiding 8080 where proxy servers like nginx may bind).
 * - Runs all four isolated verification suites sequentially against `demo-karavali-feild` only:
 *     1. Rules Emulator test suite (`firestore.rules.test.mjs`)
 *     2. Business Firestore integration/transaction tests (`tests/emulator/firestore.business.integration.test.mjs`)
 *     3. JSON backup/restore drill (`scripts/backup-restore-drill.mjs`)
 *     4. Native `--export-on-exit` / `--import` 28-collection drill (`scripts/full-emulator-export-import-drill.mjs`)
 * - Cleans up all temporary config files and export directories in `finally`.
 *
 * Never targets `karavali-feild` or `kinetic-surface-v4flp`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ALLOWED_EMULATOR_PROJECT_ID } from './check-emulator-env.mjs';

const MIN_JAVA_MAJOR = 21;
const PREFERRED_PORTS = [8085, 8086, 8088, 8090, 8180, 8280, 8380];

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
      reason: `JAVA_TOO_OLD (found ${major}, need ${MIN_JAVA_MAJOR}+)`,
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

async function pickFreePort() {
  for (const port of PREFERRED_PORTS) {
    if (port === 8080) continue;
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
        if (port && port !== 8080) resolve(port);
        else reject(new Error('Could not allocate an ephemeral free port outside 8080.'));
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
  const java = detectJava();
  if (!java.available) {
    console.log(
      JSON.stringify(
        {
          status: 'BLOCKED (NO_JAVA)',
          reason: java.reason,
          minJavaMajor: MIN_JAVA_MAJOR,
          projectId: ALLOWED_EMULATOR_PROJECT_ID,
          rulesEmulator: 'BLOCKED (NO_JAVA)',
          businessTransactionEmulator: 'BLOCKED (NO_JAVA)',
          jsonBackupRestoreDrill: 'BLOCKED (NO_JAVA)',
          nativeExportImport28ColDrill: 'BLOCKED (NO_JAVA)',
          hint: 'Install Temurin/OpenJDK 21+ (or 25) locally and re-run `node scripts/run-emulator-suite.mjs`.',
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  const port = await pickFreePort();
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
      firestore: {
        host: '127.0.0.1',
        port,
      },
      singleProjectMode: true,
    },
  };

  await fs.writeFile(tmpConfig, JSON.stringify(configPayload, null, 2), 'utf8');
  const baseEnv = {
    ...process.env,
    EMO_PROJECT_ID: ALLOWED_EMULATOR_PROJECT_ID,
    GCLOUD_PROJECT: ALLOWED_EMULATOR_PROJECT_ID,
  };

  try {
    console.log(`Using ${java.raw} on dynamic free port 127.0.0.1:${port} (project: ${ALLOWED_EMULATOR_PROJECT_ID})`);

    runStep(
      '1/5 Rules Emulator Suite',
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
      '2/5 Business Firestore Integration & Transaction Suite',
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
      '3/5 JSON Backup/Restore Drill (18 Business Collections)',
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
      '4/5 Native Export Drill (All 28 Collections)',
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
      '5/5 Native Import & Verify Drill (All 28 Collections)',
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
