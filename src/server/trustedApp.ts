/**
 * Phase 5.6 — Trusted Server API Factory (`Express` router + hardening middleware).
 *
 * Mounted by `server.ts` and directly testable in unit, Auth Emulator, and
 * full Auth + Firestore Emulator integration suites.
 */

import express, { type Express, type NextFunction, type Request, type Response } from 'express';

import type { TxRunner } from '../utils/businessTransactions.ts';
import { validateTrustedSalesInvoicePayload } from '../utils/trustedPostingValidator.ts';
import {
  requireActiveKaravaliUser,
  requireFirebaseIdentity,
  requireKaravaliRole,
  type AuthenticatedRequest,
  type TokenVerifier,
} from './authMiddleware.ts';
import {
  provisionOrganizationUser,
  type AdminAuthProvisioner,
  type ProvisionUserRequestPayload,
} from './adminProvisioningService.ts';
import { bootstrapAuthenticatedUser } from './userBootstrapService.ts';
import {
  createAdminFirestoreDataReader,
  createAdminFirestoreTxRunner,
  evaluateAdminProvisioningEnv,
  evaluateTrustedServerEnv,
  evaluateUserBootstrapEnv,
  getProvisioningAdminAuth,
  getProvisioningAdminFirestore,
  getTrustedAdminAuth,
  getTrustedAdminFirestore,
  getUserBootstrapAdminAuth,
  getUserBootstrapAdminFirestore,
  type AdminProvisioningEnvEvaluation,
  type ServerDataReader,
  type TrustedServerEnvEvaluation,
  type UserBootstrapEnvEvaluation,
} from './firebaseAdmin.ts';
import {
  getSalesmanCatalog,
  getSalesmanDailySummary,
  getSalesmanMySales,
  getSalesmanMyStock,
  getSalesmanShopHistory,
} from './salesmanReadService.ts';
import {
  executeTrustedCommit,
  TrustedApiError,
  type TrustedCommitEnvelope,
} from './trustedPostingService.ts';

export interface TrustedServerDeps {
  env?: Record<string, string | undefined>;
  /** Optional injected overrides for deterministic unit & Auth-Emulator-only tests */
  tokenVerifier?: TokenVerifier;
  authProvisioner?: AdminAuthProvisioner;
  txRunner?: TxRunner;
  dataReader?: ServerDataReader;
  rateLimitMaxPerMinute?: number;
  requestTimeoutMs?: number;
  isFrontendReady?: () => boolean;
  onSafeAuditLog?: (entry: SafeApiAuditEntry) => void;
}

export interface SafeApiAuditEntry {
  timestampIso: string;
  method: string;
  path: string;
  status: number;
  code?: string;
  operation?: string;
  actorUid?: string;
  actorRole?: string;
  durationMs: number;
}

function createSimpleRateLimiter(maxPerMinute: number) {
  const buckets = new Map<string, { count: number; resetAtMs: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = (req.ip || req.socket?.remoteAddress || 'unknown').trim();
    const now = Date.now();
    const bucket = buckets.get(ip);
    if (!bucket || now >= bucket.resetAtMs) {
      buckets.set(ip, { count: 1, resetAtMs: now + 60_000 });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > maxPerMinute) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }
    next();
  };
}

export const DEFAULT_PRODUCTION_ALLOWED_ORIGINS: ReadonlyArray<string> = [
  'https://karavali-field-route.ai.studio',
  'https://karavali-field-route-256194139872.asia-southeast1.run.app',
];

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function buildAllowedOriginSet(env: Record<string, string | undefined>): Set<string> {
  const allowed = new Set<string>(DEFAULT_PRODUCTION_ALLOWED_ORIGINS.map((o) => o.toLowerCase()));
  if (env.APP_URL) {
    const normalized = normalizeOrigin(env.APP_URL);
    if (normalized) allowed.add(normalized);
  }
  if (env.ALLOWED_ORIGINS) {
    for (const entry of env.ALLOWED_ORIGINS.split(',')) {
      const normalized = normalizeOrigin(entry);
      if (normalized) allowed.add(normalized);
    }
  }
  return allowed;
}

export function isAllowedOrigin(
  origin: string | undefined,
  env: Record<string, string | undefined>,
): boolean {
  if (!origin) return true; // Same-origin navigation or non-browser client
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{2,5})?$/i.test(normalized)) return true;
  const allowlist = buildAllowedOriginSet(env);
  return allowlist.has(normalized);
}

export function attachTrustedApiRoutes(app: Express, deps: TrustedServerDeps = {}): {
  getEnvStatus: () => TrustedServerEnvEvaluation;
  getProvisioningStatus: () => AdminProvisioningEnvEvaluation;
  getUserBootstrapStatus: () => UserBootstrapEnvEvaluation;
} {
  const envSource = deps.env ?? process.env;
  const getEnvStatus = () => evaluateTrustedServerEnv(envSource);
  const getProvisioningStatus = () => evaluateAdminProvisioningEnv(envSource);
  const getUserBootstrapStatus = () => evaluateUserBootstrapEnv(envSource);
  const provisioningExplicitlyDisabled =
    (envSource.KARAVALI_ADMIN_PROVISIONING_MODE || '').trim().toLowerCase() === 'disabled';
  const bootstrapExplicitlyDisabled =
    (envSource.KARAVALI_USER_BOOTSTRAP_MODE || '').trim().toLowerCase() === 'disabled';
  const hasInjectedFinancialBackend = Boolean(deps.tokenVerifier && deps.txRunner && deps.dataReader);
  const hasInjectedProvisioningBackend = Boolean(deps.tokenVerifier && deps.dataReader && deps.authProvisioner);
  const hasInjectedBootstrapBackend = Boolean(deps.tokenVerifier && deps.dataReader);
  const isBackendActive = () => hasInjectedFinancialBackend || getEnvStatus().enabled;
  const isProvisioningActive = () =>
    !provisioningExplicitlyDisabled &&
    (hasInjectedProvisioningBackend || hasInjectedFinancialBackend || getProvisioningStatus().enabled);
  const isUserBootstrapActive = () =>
    !bootstrapExplicitlyDisabled &&
    (hasInjectedBootstrapBackend || getUserBootstrapStatus().enabled);

  const getTokenVerifier = (): TokenVerifier => {
    if (deps.tokenVerifier) return deps.tokenVerifier;
    const auth = getTrustedAdminAuth(envSource);
    return {
      verifyIdToken: (token: string, checkRevoked = true) => auth.verifyIdToken(token, checkRevoked),
    };
  };

  const getProvisioningTokenVerifier = (): TokenVerifier => {
    if (deps.tokenVerifier) return deps.tokenVerifier;
    const auth = getProvisioningAdminAuth(envSource);
    return {
      verifyIdToken: (token: string, checkRevoked = true) => auth.verifyIdToken(token, checkRevoked),
    };
  };

  const getBootstrapTokenVerifier = (): TokenVerifier => {
    if (deps.tokenVerifier) return deps.tokenVerifier;
    const auth = getUserBootstrapAdminAuth(envSource);
    return {
      verifyIdToken: (token: string, checkRevoked = true) => auth.verifyIdToken(token, checkRevoked),
    };
  };

  const getTxRunner = (): TxRunner => {
    if (deps.txRunner) return deps.txRunner;
    return createAdminFirestoreTxRunner(getTrustedAdminFirestore(envSource));
  };

  const getDataReader = (): ServerDataReader => {
    if (deps.dataReader) return deps.dataReader;
    return createAdminFirestoreDataReader(getTrustedAdminFirestore(envSource));
  };

  const getProvisioningDataReader = (): ServerDataReader => {
    if (deps.dataReader) return deps.dataReader;
    return createAdminFirestoreDataReader(getProvisioningAdminFirestore(envSource));
  };

  const getBootstrapDataReader = (): ServerDataReader => {
    if (deps.dataReader) return deps.dataReader;
    return createAdminFirestoreDataReader(getUserBootstrapAdminFirestore(envSource));
  };

  const getAuthProvisioner = (): AdminAuthProvisioner => {
    if (deps.authProvisioner) return deps.authProvisioner;
    const auth = getProvisioningAdminAuth(envSource);
    return {
      getUser: (uid: string) => auth.getUser(uid),
      getUserByEmail: (email: string) => auth.getUserByEmail(email),
      setCustomUserClaims: (uid: string, claims: Record<string, unknown> | null) =>
        auth.setCustomUserClaims(uid, claims),
      revokeRefreshTokens: (uid: string) => auth.revokeRefreshTokens(uid),
    };
  };

  const getBootstrapAuthLookup = () => {
    if (deps.authProvisioner) {
      return { getUser: (uid: string) => deps.authProvisioner!.getUser(uid) };
    }
    if (deps.tokenVerifier && deps.dataReader) {
      return undefined;
    }
    const auth = getUserBootstrapAdminAuth(envSource);
    return {
      getUser: (uid: string) => auth.getUser(uid),
    };
  };

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
    next();
  });

  // Strict JSON body limit (1mb) with clean malformed-JSON 400 error
  app.use(express.json({ limit: '1mb' }));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({
        ok: false,
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
      });
      return;
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds maximum allowed size (1MB).',
      });
      return;
    }
    next(err);
  });

  const apiRateLimit = createSimpleRateLimiter(deps.rateLimitMaxPerMinute ?? 120);
  const timeoutMs = deps.requestTimeoutMs ?? 15_000;

  // API-scoped hardening: no-store, origin validation, timeout, safe audit logging
  app.use('/api', apiRateLimit, (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin, envSource)) {
      res.status(403).json({
        ok: false,
        code: 'ORIGIN_NOT_ALLOWED',
        message: 'Cross-origin API access is restricted.',
      });
      return;
    }

    const startedAt = Date.now();
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        res.status(504).json({
          ok: false,
          code: 'REQUEST_TIMEOUT',
          message: 'Trusted API request timed out.',
        });
      }
    }, timeoutMs);

    res.on('finish', () => {
      clearTimeout(timer);
      if (deps.onSafeAuditLog) {
        deps.onSafeAuditLog({
          timestampIso: new Date().toISOString(),
          method: req.method,
          path: req.path,
          status: res.statusCode,
          operation: typeof req.body?.operation === 'string' ? req.body.operation : undefined,
          actorUid: req.karavaliActor?.uid,
          actorRole: req.karavaliActor?.role,
          durationMs: Date.now() - startedAt,
        });
      }
    });
    next();
  });

  // Simple process liveness endpoint (no secrets, no private config, no DB calls)
  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      status: 'alive',
    });
  });

  // Readiness endpoint — honestly separates web app readiness from Business Suite posting
  app.get('/readyz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const envEval = getEnvStatus();
    const active = isBackendActive();
    const provEval = getProvisioningStatus();
    const provActive = isProvisioningActive();
    const bootEval = getUserBootstrapStatus();
    const bootActive = isUserBootstrapActive();
    const frontendReady = deps.isFrontendReady ? deps.isFrontendReady() : true;
    res.status(frontendReady ? 200 : 503).json({
      ok: frontendReady,
      status: frontendReady ? 'ready' : 'not_ready',
      frontendReady,
      businessTrustedPostingReady: active,
      trustedPostingMode: active ? (envEval.enabled ? envEval.mode : 'emulator') : 'disabled',
      trustedPostingProjectId: envEval.enabled ? envEval.projectId : null,
      adminProvisioningReady: provActive,
      adminProvisioningMode: provActive ? (provEval.enabled ? provEval.mode : 'emulator') : 'disabled',
      adminProvisioningProjectId: provEval.enabled ? provEval.projectId : null,
      userBootstrapReady: bootActive,
      userBootstrapMode: bootActive ? (bootEval.enabled ? bootEval.mode : 'emulator') : 'disabled',
      userBootstrapProjectId: bootEval.enabled ? bootEval.projectId : null,
    });
  });

  // Health endpoint — strictly reports verified server environment status
  app.get('/api/health', (_req, res) => {
    const envEval = getEnvStatus();
    const provEval = getProvisioningStatus();
    const bootEval = getUserBootstrapStatus();
    const active = isBackendActive();
    const provActive = isProvisioningActive();
    const bootActive = isUserBootstrapActive();
    const resolvedPostingMode = active ? (envEval.enabled ? envEval.mode : 'emulator') : 'disabled';
    res.json({
      ok: true,
      app: 'Karavali Field',
      mapProvider: 'maplibre-openfreemap',
      trustedPostingCommitEnabled: active,
      trustedPostingMode: resolvedPostingMode,
      trustedPostingProjectId: envEval.enabled ? envEval.projectId : null,
      trustedPostingStatus: active
        ? resolvedPostingMode === 'live_enabled'
          ? 'live_trusted_posting_active'
          : 'emulator_trusted_posting_active'
        : `fail_closed:${envEval.reasonCode.toLowerCase()}`,
      adminProvisioningEnabled: provActive,
      adminProvisioningMode: provActive ? (provEval.enabled ? provEval.mode : 'emulator') : 'disabled',
      adminProvisioningProjectId: provEval.enabled ? provEval.projectId : null,
      userBootstrapEnabled: bootActive,
      userBootstrapMode: bootActive ? (bootEval.enabled ? bootEval.mode : 'emulator') : 'disabled',
      userBootstrapProjectId: bootEval.enabled ? bootEval.projectId : null,
    });
  });

  // Enforce application/json on POST /api/business/*
  const requireJsonContentType = (req: Request, res: Response, next: NextFunction): void => {
    const ct = req.headers['content-type'] || '';
    if (!ct.toLowerCase().includes('application/json')) {
      res.status(415).json({
        ok: false,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Content-Type must be application/json.',
      });
      return;
    }
    next();
  };

  // Preserved Phase 5.5 zero-write preflight validation endpoint
  app.post('/api/business/trusted-post/validate', requireJsonContentType, (req, res) => {
    const result = validateTrustedSalesInvoicePayload(req.body);
    if (!result.ok) {
      res.status(400).json({
        ok: false,
        code: result.tamperDetected ? 'TAMPER_OR_POLICY_VIOLATION' : 'VALIDATION_ERROR',
        errors: result.errors,
        recalculated: result.recalculated ?? null,
      });
      return;
    }
    res.json({
      ok: true,
      recalculated: result.recalculated,
    });
  });

  // Fail-closed gate for financial trusted posting & salesman read endpoints
  const requireTrustedBackendEnabled = (_req: Request, res: Response, next: NextFunction): void => {
    if (!isBackendActive()) {
      const envEval = getEnvStatus();
      res.status(503).json({
        ok: false,
        code: 'TRUSTED_POSTING_UNAVAILABLE',
        reasonCode: envEval.reasonCode,
        message: envEval.reasonMessage,
      });
      return;
    }
    next();
  };

  // Narrowly scoped fail-closed gate for Admin & Team provisioning endpoints ONLY
  const requireAdminProvisioningEnabled = (_req: Request, res: Response, next: NextFunction): void => {
    if (!isProvisioningActive()) {
      const provEval = getProvisioningStatus();
      res.status(503).json({
        ok: false,
        code: 'ADMIN_PROVISIONING_UNAVAILABLE',
        reasonCode: provEval.reasonCode,
        message: provEval.reasonMessage,
      });
      return;
    }
    next();
  };

  // Dedicated fail-closed gate for idempotent pending-user bootstrap ONLY (decoupled from Admin provisioning)
  const requireUserBootstrapEnabled = (_req: Request, res: Response, next: NextFunction): void => {
    if (!isUserBootstrapActive()) {
      const bootEval = getUserBootstrapStatus();
      res.status(503).json({
        ok: false,
        code: 'USER_BOOTSTRAP_UNAVAILABLE',
        reasonCode: bootEval.reasonCode,
        message: bootEval.reasonMessage,
      });
      return;
    }
    next();
  };

  const authChain = [
    requireTrustedBackendEnabled,
    requireFirebaseIdentity(getTokenVerifier),
    requireActiveKaravaliUser(getDataReader),
  ];

  const provisioningAuthChain = [
    requireAdminProvisioningEnabled,
    requireFirebaseIdentity(getProvisioningTokenVerifier),
    requireActiveKaravaliUser(getProvisioningDataReader),
  ];

  // Authoritative server-side commit endpoint (allowlisted operations ONLY)
  app.post(
    '/api/business/trusted-post/commit',
    requireJsonContentType,
    ...authChain,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = await executeTrustedCommit({
          runner: getTxRunner(),
          reader: getDataReader(),
          actor: req.karavaliActor!,
          envelope: req.body as TrustedCommitEnvelope,
        });
        res.status(result.idempotentReplay ? 200 : 201).json(result);
      } catch (err) {
        if (err instanceof TrustedApiError) {
          res.status(err.status).json({
            ok: false,
            code: err.code,
            message: err.message,
            ...(err.details ? { details: err.details } : {}),
          });
          return;
        }
        res.status(500).json({
          ok: false,
          code: 'INTERNAL_POSTING_ERROR',
          message: 'Unexpected error while committing trusted transaction.',
        });
      }
    },
  );

  // Scoped Authenticated Salesman Read Endpoints (Safe DTOs — zero cost/journal/cross-salesman leaks)
  const wrapReadHandler = (
    fn: (reader: ServerDataReader, actor: NonNullable<AuthenticatedRequest['karavaliActor']>, query: Record<string, unknown>) => Promise<unknown>,
  ) => {
    return async (req: AuthenticatedRequest, res: Response): Promise<void> => {
      try {
        const data = await fn(getDataReader(), req.karavaliActor!, req.query as Record<string, unknown>);
        res.status(200).json(data);
      } catch (err) {
        if (err instanceof TrustedApiError) {
          res.status(err.status).json({
            ok: false,
            code: err.code,
            message: err.message,
          });
          return;
        }
        res.status(500).json({
          ok: false,
          code: 'INTERNAL_READ_ERROR',
          message: 'Failed to load scoped salesman read model.',
        });
      }
    };
  };

  app.get('/api/business/salesman/catalog', ...authChain, wrapReadHandler(getSalesmanCatalog));
  app.get('/api/business/salesman/my-stock', ...authChain, wrapReadHandler(getSalesmanMyStock));
  app.get('/api/business/salesman/my-sales', ...authChain, wrapReadHandler(getSalesmanMySales));
  app.get('/api/business/salesman/shop-history', ...authChain, wrapReadHandler(getSalesmanShopHistory));
  app.get('/api/business/salesman/daily-summary', ...authChain, wrapReadHandler(getSalesmanDailySummary));

  // Idempotent server-side user profile bootstrap for ANY verified Firebase Auth user.
  // Explicitly decoupled from `KARAVALI_ADMIN_PROVISIONING_MODE` and `KARAVALI_TRUSTED_POST_MODE`
  // so brand-new Google users safely create unassigned pending-access profiles while Admin
  // provisioning stays `disabled` and financial posting stays `live_disabled`.
  app.post(
    '/api/auth/bootstrap',
    requireJsonContentType,
    requireUserBootstrapEnabled,
    requireFirebaseIdentity(getBootstrapTokenVerifier),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = await bootstrapAuthenticatedUser({
          decoded: req.firebaseToken!,
          dataReader: getBootstrapDataReader(),
          authUserLookup: getBootstrapAuthLookup(),
        });
        res.status(result.created ? 201 : 200).json(result);
      } catch (err) {
        if (err instanceof TrustedApiError) {
          res.status(err.status).json({
            ok: false,
            code: err.code,
            message: err.message,
          });
          return;
        }
        const rawCode =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        const rawMsg = err instanceof Error ? err.message : '';
        const isBackendPermissionOrCred =
          rawCode === '7' ||
          /permission_denied|could not load the default credentials|default credentials/i.test(rawMsg);
        if (isBackendPermissionOrCred) {
          res.status(503).json({
            ok: false,
            code: 'USER_BOOTSTRAP_UNAVAILABLE',
            message:
              'Server user bootstrap credentials are not granted in this runtime; falling back to rules-validated registration.',
          });
          return;
        }
        res.status(500).json({
          ok: false,
          code: 'BOOTSTRAP_ERROR',
          message: 'Unexpected error while registering your Karavali Field profile.',
        });
      }
    },
  );

  // Phase 5.9 / 5.12: Verified server-side auth & organisation status (safe DTO — zero tokens/secrets)
  app.get('/api/admin/auth-status', ...provisioningAuthChain, (req: AuthenticatedRequest, res: Response) => {
    const actor = req.karavaliActor!;
    res.status(200).json({
      ok: true,
      uid: actor.uid,
      role: actor.role,
      active: actor.active,
      organizationId: actor.organizationId,
      claimRolePresent: typeof req.firebaseToken?.role === 'string',
      claimRole: req.firebaseToken?.role ?? null,
    });
  });

  // Phase 5.9 / 5.12: Secure server-side Admin & team member provisioning (sets custom claims + admins/{uid} + users/{uid})
  app.post(
    '/api/admin/users/provision',
    requireJsonContentType,
    ...provisioningAuthChain,
    requireKaravaliRole(['admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = await provisionOrganizationUser({
          actor: req.karavaliActor!,
          authProvisioner: getAuthProvisioner(),
          dataReader: getProvisioningDataReader(),
          payload: (req.body ?? {}) as ProvisionUserRequestPayload,
        });
        res.status(200).json(result);
      } catch (err) {
        if (err instanceof TrustedApiError) {
          res.status(err.status).json({
            ok: false,
            code: err.code,
            message: err.message,
          });
          return;
        }
        res.status(500).json({
          ok: false,
          code: 'PROVISIONING_ERROR',
          message: 'Unexpected error while provisioning user account.',
        });
      }
    },
  );

  return { getEnvStatus, getProvisioningStatus, getUserBootstrapStatus };
}

/**
 * Creates a standalone API-only Express app (without Vite) for automated tests & Emulator E2E.
 */
export function createTrustedApiApp(deps: TrustedServerDeps = {}): Express {
  const app = express();
  attachTrustedApiRoutes(app, deps);
  return app;
}
