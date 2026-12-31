/**
 * Fail-closed Firebase Auth & Firestore Emulator safety guard for Karavali Field (Phase 5.6).
 *
 * Ensures tests and backup/restore drills can ONLY execute against the isolated
 * local Emulator project `demo-karavali-feild` on localhost/127.0.0.1/[::1].
 * Never targets live `karavali-feild` or forbidden `kinetic-surface-v4flp`.
 */
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWED_EMULATOR_PROJECT_ID = 'demo-karavali-feild';
export const FORBIDDEN_PROJECT_IDS = new Set([
  'karavali-feild',
  'karavali-feild-route',
  'kinetic-surface-v4flp',
]);

export function parseLocalEmulatorHost(rawHost, envVarName = 'FIRESTORE_EMULATOR_HOST') {
  if (typeof rawHost !== 'string' || !rawHost.trim()) {
    throw new Error(
      `BLOCKED: ${envVarName} is not set. Refusing to run without an explicit local Emulator.`,
    );
  }
  const trimmed = rawHost.trim();
  const match = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})$/.exec(trimmed);
  if (!match) {
    throw new Error(
      `BLOCKED: ${envVarName}="${trimmed}" is not a valid local host (expected 127.0.0.1:PORT, localhost:PORT, or [::1]:PORT without http://).`,
    );
  }
  const hostname = match[1] === '[::1]' ? '::1' : match[1];
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`BLOCKED: Invalid port in ${envVarName}="${trimmed}".`);
  }
  return { raw: trimmed, hostname, port };
}

export function resolveSafeEmulatorProjectId(env = process.env) {
  const candidates = [
    env.EMO_PROJECT_ID,
    env.KARAVALI_EMULATOR_PROJECT_ID,
    env.GCLOUD_PROJECT,
    env.FIREBASE_PROJECT,
    env.VITE_FIREBASE_PROJECT_ID,
  ]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);

  for (const cand of candidates) {
    if (FORBIDDEN_PROJECT_IDS.has(cand)) {
      throw new Error(
        `BLOCKED: Forbidden project ID "${cand}" detected in environment. Emulator scripts only allow "${ALLOWED_EMULATOR_PROJECT_ID}".`,
      );
    }
    if (cand !== ALLOWED_EMULATOR_PROJECT_ID) {
      throw new Error(
        `BLOCKED: Unexpected project ID "${cand}". Expected strictly "${ALLOWED_EMULATOR_PROJECT_ID}".`,
      );
    }
  }
  return ALLOWED_EMULATOR_PROJECT_ID;
}

export function checkTcpReachable(hostname, port, label = 'Firestore Emulator', timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: hostname, port });
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(null));
    socket.once('timeout', () =>
      finish(new Error(`BLOCKED: Timed out connecting to ${label} at ${hostname}:${port}.`)),
    );
    socket.once('error', (err) =>
      finish(
        new Error(
          `BLOCKED: ${label} unreachable at ${hostname}:${port} (${err.message}). Start the emulator (Firestore requires JDK 25+).`,
        ),
      ),
    );
  });
}

export async function checkFirestoreEmulatorSignature(hostRaw, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${hostRaw}/`, {
      method: 'GET',
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const server = (res.headers.get('server') || '').toLowerCase();
    const body = (await res.text()).trim();
    if (contentType.includes('text/html') || server.includes('nginx')) {
      throw new Error(
        `BLOCKED: Service at ${hostRaw} is an HTTP web/proxy server (${server || contentType}), NOT the Firestore Emulator.`,
      );
    }
    if (body !== 'Ok') {
      throw new Error(
        `BLOCKED: Service at ${hostRaw} did not return the Firestore Emulator signature ("Ok").`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('BLOCKED:')) {
      throw err;
    }
    throw new Error(
      `BLOCKED: Could not verify Firestore Emulator at ${hostRaw} (${err instanceof Error ? err.message : String(err)}).`,
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function checkAuthEmulatorSignature(hostRaw, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${hostRaw}/`, {
      method: 'GET',
      signal: controller.signal,
    });
    const body = await res.json();
    if (!body?.authEmulator?.ready) {
      throw new Error(`BLOCKED: Service at ${hostRaw} did not report authEmulator.ready=true.`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('BLOCKED:')) {
      throw err;
    }
    throw new Error(
      `BLOCKED: Could not verify Auth Emulator at ${hostRaw} (${err instanceof Error ? err.message : String(err)}).`,
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function assertAuthEmulatorSafe(env = process.env) {
  const host = parseLocalEmulatorHost(env.FIREBASE_AUTH_EMULATOR_HOST, 'FIREBASE_AUTH_EMULATOR_HOST');
  const projectId = resolveSafeEmulatorProjectId(env);
  await checkTcpReachable(host.hostname, host.port, 'Auth Emulator');
  await checkAuthEmulatorSignature(host.raw);
  return { host: host.raw, hostname: host.hostname, port: host.port, projectId };
}

export async function assertEmulatorSafe(env = process.env) {
  const host = parseLocalEmulatorHost(env.FIRESTORE_EMULATOR_HOST, 'FIRESTORE_EMULATOR_HOST');
  const projectId = resolveSafeEmulatorProjectId(env);
  await checkTcpReachable(host.hostname, host.port, 'Firestore Emulator');
  await checkFirestoreEmulatorSignature(host.raw);
  let authHost = null;
  if (env.FIREBASE_AUTH_EMULATOR_HOST) {
    const authInfo = await assertAuthEmulatorSafe(env);
    authHost = authInfo.host;
  }
  return { host: host.raw, hostname: host.hostname, port: host.port, authHost, projectId };
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const authOnly = process.argv.includes('--auth-only');
  const runner = authOnly ? assertAuthEmulatorSafe : assertEmulatorSafe;
  runner()
    .then((info) => {
      console.log(
        authOnly
          ? `AUTH_EMULATOR_SAFE_OK host=${info.host} project=${info.projectId}`
          : `EMULATOR_SAFE_OK host=${info.host} authHost=${info.authHost ?? 'none'} project=${info.projectId}`,
      );
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
