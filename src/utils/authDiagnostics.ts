/**
 * Safe, zero-secret Authentication & Session Lifecycle Diagnostics.
 *
 * Security Invariants:
 * - NEVER logs passwords, OAuth credentials, ID tokens, refresh tokens,
 *   session cookies, API keys, Authorization headers, or private financial amounts.
 * - Masks Firebase UIDs in diagnostic output (`LcY7...Nml`).
 * - Keeps an in-memory ring buffer (max 80 entries) so Admins & developers can
 *   conclusively distinguish genuine Firebase Auth sign-outs from UI redirects,
 *   profile-load errors, Safari ITP cross-origin issues, or expired tokens.
 */

export type AuthPersistenceMode = 'local' | 'session' | 'unconfigured' | 'failed';

export type AuthLifecycleEventType =
  | 'auth_init'
  | 'persistence_configured'
  | 'persistence_fallback'
  | 'persistence_failed'
  | 'auth_state_changed'
  | 'id_token_changed'
  | 'redirect_result_checked'
  | 'signin_started'
  | 'signin_completed'
  | 'signin_cancelled'
  | 'signin_failed'
  | 'profile_load_started'
  | 'profile_load_ok'
  | 'profile_load_failed'
  | 'role_resolved'
  | 'token_refresh_started'
  | 'token_refresh_ok'
  | 'token_refresh_failed'
  | 'api_auth_status'
  | 'visibility_resume'
  | 'pageshow_resume'
  | 'explicit_signout';

export interface AuthLifecycleEvent {
  id: string;
  timestampIso: string;
  timestampMs: number;
  event: AuthLifecycleEventType;
  uidMasked: string | null;
  hasCurrentUser: boolean;
  persistenceMode: AuthPersistenceMode;
  projectId: string;
  origin: string;
  detail: Record<string, string | number | boolean | null>;
}

export interface AuthDiagnosticsSummary {
  projectId: string;
  origin: string;
  persistenceMode: AuthPersistenceMode;
  persistenceFallbackReason: string | null;
  currentUidMasked: string | null;
  hasCurrentUser: boolean;
  lastSignOutSource: string | null;
  lastSignOutAtIso: string | null;
  unexpectedNullAuthCount: number;
  events: AuthLifecycleEvent[];
}

const MAX_DIAGNOSTIC_ENTRIES = 80;

const FORBIDDEN_KEY_PATTERN =
  /token|password|secret|apikey|api_key|authorization|cookie|credential|private|paise|amount|price|cost|margin|balance/i;

const FORBIDDEN_VALUE_PATTERN = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/; // JWT prefix guard

let seqCounter = 0;
let activeProjectId = 'karavali-feild-route';
let activeOrigin = '';
let activePersistenceMode: AuthPersistenceMode = 'unconfigured';
let persistenceFallbackReason: string | null = null;
let lastUidMasked: string | null = null;
let lastHasCurrentUser = false;
let lastSignOutSource: string | null = null;
let lastSignOutAtIso: string | null = null;
let unexpectedNullAuthCount = 0;
const ringBuffer: AuthLifecycleEvent[] = [];
const listeners = new Set<() => void>();

/**
 * Masks a Firebase UID for safe diagnostic output (e.g. `LcY7gh79nANU4wcKrQZENml` -> `LcY7...Nml`).
 */
export function maskUidForDiagnostics(uid: string | null | undefined): string | null {
  if (!uid || typeof uid !== 'string') return null;
  const trimmed = uid.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 7) {
    return `${trimmed.slice(0, 2)}***`;
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-3)}`;
}

/**
 * Strips any secret-like keys or JWT-shaped strings before writing to diagnostics.
 */
export function sanitizeDiagnosticDetail(
  detail?: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const safe: Record<string, string | number | boolean | null> = {};
  if (!detail || typeof detail !== 'object') return safe;
  for (const [key, raw] of Object.entries(detail)) {
    if (FORBIDDEN_KEY_PATTERN.test(key)) {
      continue;
    }
    if (raw === null || raw === undefined) {
      safe[key] = null;
    } else if (typeof raw === 'boolean' || typeof raw === 'number') {
      safe[key] = Number.isFinite(raw as number) || typeof raw === 'boolean' ? raw : null;
    } else if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (FORBIDDEN_VALUE_PATTERN.test(trimmed) || /^bearer\s+/i.test(trimmed)) {
        safe[key] = '[redacted]';
      } else {
        safe[key] = trimmed.length > 180 ? `${trimmed.slice(0, 177)}...` : trimmed;
      }
    } else {
      safe[key] = '[omitted]';
    }
  }
  return safe;
}

export function setAuthDiagnosticsContext(ctx: {
  projectId?: string;
  origin?: string;
  persistenceMode?: AuthPersistenceMode;
  persistenceFallbackReason?: string | null;
}): void {
  if (ctx.projectId) activeProjectId = ctx.projectId;
  if (typeof ctx.origin === 'string') activeOrigin = ctx.origin;
  if (ctx.persistenceMode) activePersistenceMode = ctx.persistenceMode;
  if (ctx.persistenceFallbackReason !== undefined) {
    persistenceFallbackReason = ctx.persistenceFallbackReason;
  }
}

export function recordAuthLifecycleEvent(params: {
  event: AuthLifecycleEventType;
  uid?: string | null;
  hasCurrentUser?: boolean;
  persistenceMode?: AuthPersistenceMode;
  projectId?: string;
  origin?: string;
  detail?: Record<string, unknown>;
}): AuthLifecycleEvent {
  const nowMs = Date.now();
  const timestampIso = new Date(nowMs).toISOString();
  const origin =
    params.origin ??
    (activeOrigin || (typeof window !== 'undefined' && window.location ? window.location.origin : 'server'));
  const projectId = params.projectId ?? activeProjectId;
  const persistenceMode = params.persistenceMode ?? activePersistenceMode;
  const uidMasked = params.uid !== undefined ? maskUidForDiagnostics(params.uid) : lastUidMasked;
  const hasCurrentUser =
    params.hasCurrentUser !== undefined ? params.hasCurrentUser : uidMasked !== null;

  activeProjectId = projectId;
  activeOrigin = origin;
  activePersistenceMode = persistenceMode;
  if (params.event === 'auth_state_changed' || params.event === 'explicit_signout') {
    lastUidMasked = uidMasked;
    lastHasCurrentUser = hasCurrentUser;
  } else if (uidMasked !== null) {
    lastUidMasked = uidMasked;
    lastHasCurrentUser = hasCurrentUser;
  }

  const safeDetail = sanitizeDiagnosticDetail(params.detail);

  if (params.event === 'explicit_signout') {
    lastSignOutSource = String(safeDetail.source || 'explicit_call');
    lastSignOutAtIso = timestampIso;
  }
  if (
    params.event === 'auth_state_changed' &&
    !hasCurrentUser &&
    safeDetail.source === 'unexpected_null_auth_state'
  ) {
    unexpectedNullAuthCount += 1;
  }

  seqCounter += 1;
  const entry: AuthLifecycleEvent = {
    id: `auth_evt_${nowMs}_${seqCounter}`,
    timestampIso,
    timestampMs: nowMs,
    event: params.event,
    uidMasked,
    hasCurrentUser,
    persistenceMode,
    projectId,
    origin,
    detail: safeDetail,
  };

  ringBuffer.push(entry);
  if (ringBuffer.length > MAX_DIAGNOSTIC_ENTRIES) {
    ringBuffer.splice(0, ringBuffer.length - MAX_DIAGNOSTIC_ENTRIES);
  }

  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Never let a diagnostic UI listener break auth flows
    }
  }

  return entry;
}

export function getAuthLifecycleEvents(): AuthLifecycleEvent[] {
  return [...ringBuffer];
}

export function getAuthDiagnosticsSummary(): AuthDiagnosticsSummary {
  return {
    projectId: activeProjectId,
    origin:
      activeOrigin || (typeof window !== 'undefined' && window.location ? window.location.origin : 'server'),
    persistenceMode: activePersistenceMode,
    persistenceFallbackReason,
    currentUidMasked: lastUidMasked,
    hasCurrentUser: lastHasCurrentUser,
    lastSignOutSource,
    lastSignOutAtIso,
    unexpectedNullAuthCount,
    events: [...ringBuffer],
  };
}

export function subscribeAuthDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearAuthDiagnosticsForTests(): void {
  ringBuffer.length = 0;
  seqCounter = 0;
  activePersistenceMode = 'unconfigured';
  persistenceFallbackReason = null;
  lastUidMasked = null;
  lastHasCurrentUser = false;
  lastSignOutSource = null;
  lastSignOutAtIso = null;
  unexpectedNullAuthCount = 0;
}
