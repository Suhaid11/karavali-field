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
  type AuthenticatedRequest,
  type TokenVerifier,
} from './authMiddleware.ts';
import {
  createAdminFirestoreDataReader,
  createAdminFirestoreTxRunner,
  evaluateTrustedServerEnv,
  getTrustedAdminAuth,
  getTrustedAdminFirestore,
  type ServerDataReader,
  type TrustedServerEnvEvaluation,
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
} {
  const envSource = deps.env ?? process.env;
  const getEnvStatus = () => evaluateTrustedServerEnv(envSource);
  const hasInjectedBackend = Boolean(deps.tokenVerifier && deps.txRunner && deps.dataReader);
  const isBackendActive = () => hasInjectedBackend || getEnvStatus().enabled;

  const getTokenVerifier = (): TokenVerifier => {
    if (deps.tokenVerifier) return deps.tokenVerifier;
    const auth = getTrustedAdminAuth(envSource);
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

  // Readiness endpoint — honestly separates web app readiness from disabled Business Suite posting
  app.get('/readyz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const active = isBackendActive();
    const frontendReady = deps.isFrontendReady ? deps.isFrontendReady() : true;
    res.status(frontendReady ? 200 : 503).json({
      ok: frontendReady,
      status: frontendReady ? 'ready' : 'not_ready',
      frontendReady,
      businessTrustedPostingReady: active,
      trustedPostingMode: active ? 'emulator' : 'disabled',
    });
  });

  // Health endpoint — strictly reports verified server environment status
  app.get('/api/health', (_req, res) => {
    const envEval = getEnvStatus();
    const active = isBackendActive();
    res.json({
      ok: true,
      app: 'Karavali Field',
      mapProvider: 'maplibre-openfreemap',
      trustedPostingCommitEnabled: active,
      trustedPostingMode: envEval.mode,
      trustedPostingProjectId: envEval.enabled ? envEval.projectId : null,
      trustedPostingStatus: active
        ? 'emulator_trusted_posting_active'
        : `fail_closed:${envEval.reasonCode.toLowerCase()}`,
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

  // Fail-closed gate for all authenticated Firestore-backed trusted endpoints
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

  const authChain = [
    requireTrustedBackendEnabled,
    requireFirebaseIdentity(getTokenVerifier),
    requireActiveKaravaliUser(getDataReader),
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

  return { getEnvStatus };
}

/**
 * Creates a standalone API-only Express app (without Vite) for automated tests & Emulator E2E.
 */
export function createTrustedApiApp(deps: TrustedServerDeps = {}): Express {
  const app = express();
  attachTrustedApiRoutes(app, deps);
  return app;
}
