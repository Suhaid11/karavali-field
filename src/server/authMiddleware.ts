/**
 * Phase 5.6 — Server-Side Authentication & Authorization Middleware.
 *
 * Security Invariants:
 * - Extracts `Authorization: Bearer <idToken>` and NEVER logs tokens or Authorization headers.
 * - Verifies Firebase Auth ID token via `verifyIdToken(token, checkRevoked=true)`.
 * - Derives `uid`, `email`, and `role` strictly from verified token + authoritative Firestore
 *   `users/{uid}` and `admins/{uid}` records — NEVER trusts client-supplied `uid` or `role`.
 * - Rejects missing/malformed/invalid/expired/revoked/disabled tokens with HTTP 401.
 * - Rejects pending, inactive, unknown, or role-conflicting users with HTTP 403 (fail-closed).
 */

import type { NextFunction, Request, Response } from 'express';

import {
  DEFAULT_ORGANIZATION_ID,
  resolveAuthoritativeOrganizationId,
} from '../utils/organization.ts';
import type { ServerDataReader } from './firebaseAdmin.ts';

export type KaravaliRole = 'admin' | 'salesman';

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  role?: string;
  organizationId?: string;
  disabled?: boolean;
  auth_time?: number;
  exp?: number;
  firebase?: {
    sign_in_provider?: string;
  };
}

export interface TokenVerifier {
  verifyIdToken(idToken: string, checkRevoked?: boolean): Promise<VerifiedFirebaseToken>;
}

export interface KaravaliActor {
  uid: string;
  email: string;
  displayName: string;
  role: KaravaliRole;
  active: true;
  organizationId: string;
  assignedRouteIds?: string[];
}

export interface AuthenticatedRequest extends Request {
  firebaseToken?: VerifiedFirebaseToken;
  karavaliActor?: KaravaliActor;
}

interface StoredUserRecord {
  id?: string;
  uid?: string;
  email?: string;
  name?: string;
  displayName?: string;
  role?: string;
  active?: boolean;
  status?: string;
  accountStatus?: string;
  organizationId?: string;
  assignedRouteIds?: string[];
}

export interface AuthErrorShape {
  status: 401 | 403;
  code:
    | 'AUTH_TOKEN_MISSING'
    | 'AUTH_TOKEN_MALFORMED'
    | 'AUTH_TOKEN_INVALID'
    | 'AUTH_TOKEN_EXPIRED'
    | 'AUTH_TOKEN_REVOKED'
    | 'AUTH_USER_DISABLED'
    | 'USER_NOT_FOUND'
    | 'USER_INACTIVE_OR_PENDING'
    | 'ADMIN_INACTIVE'
    | 'ORGANIZATION_MISMATCH'
    | 'ROLE_CONFLICT'
    | 'ROLE_FORBIDDEN';
  message: string;
}

export function extractBearerToken(authHeader: string | undefined): { ok: true; token: string } | { ok: false; error: AuthErrorShape } {
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.trim()) {
    return {
      ok: false,
      error: {
        status: 401,
        code: 'AUTH_TOKEN_MISSING',
        message: 'Authorization Bearer token is required.',
      },
    };
  }
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || parts[1].length < 16) {
    return {
      ok: false,
      error: {
        status: 401,
        code: 'AUTH_TOKEN_MALFORMED',
        message: 'Authorization header must use Bearer <Firebase ID Token> format.',
      },
    };
  }
  return { ok: true, token: parts[1] };
}

export function mapFirebaseAuthError(err: unknown): AuthErrorShape {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : '';

  if (code === 'auth/id-token-revoked' || /revoked/i.test(msg)) {
    return {
      status: 401,
      code: 'AUTH_TOKEN_REVOKED',
      message: 'Authentication token has been revoked. Please sign in again.',
    };
  }
  if (code === 'auth/user-disabled' || /disabled/i.test(msg)) {
    return {
      status: 401,
      code: 'AUTH_USER_DISABLED',
      message: 'User account is disabled.',
    };
  }
  if (code === 'auth/id-token-expired' || /expired/i.test(msg)) {
    return {
      status: 401,
      code: 'AUTH_TOKEN_EXPIRED',
      message: 'Authentication token has expired. Please refresh your session.',
    };
  }
  return {
    status: 401,
    code: 'AUTH_TOKEN_INVALID',
    message: 'Invalid Firebase authentication token.',
  };
}

/**
 * Resolves an authoritative `KaravaliActor` from a verified Firebase token + Firestore `users/{uid}` and `admins/{uid}`.
 * Fails closed on inactive/pending users, missing profiles, or privilege conflicts between custom claims and Firestore.
 */
export async function resolveKaravaliActor(
  decoded: VerifiedFirebaseToken,
  dataReader: ServerDataReader,
): Promise<{ ok: true; actor: KaravaliActor } | { ok: false; error: AuthErrorShape }> {
  const uid = typeof decoded.uid === 'string' ? decoded.uid.trim() : '';
  if (!uid) {
    return {
      ok: false,
      error: {
        status: 401,
        code: 'AUTH_TOKEN_INVALID',
        message: 'Verified token is missing a valid uid.',
      },
    };
  }

  const [userDoc, adminDoc] = await Promise.all([
    dataReader.getDoc<StoredUserRecord>('users', uid),
    dataReader.getDoc<Record<string, unknown>>('admins', uid),
  ]);

  const claimRoleRaw = typeof decoded.role === 'string' ? decoded.role.trim().toLowerCase() : undefined;
  const userRoleRaw = typeof userDoc?.role === 'string' ? userDoc.role.trim().toLowerCase() : undefined;
  const hasAdminDoc = adminDoc !== null;

  // Phase 5.7 strict fail-closed policy:
  // Every user (Admin or Salesman) MUST have an authoritative active `users/{uid}` profile.
  if (!userDoc) {
    return {
      ok: false,
      error: {
        status: 403,
        code: 'USER_NOT_FOUND',
        message: 'No active Karavali Field user profile found for this account.',
      },
    };
  }

  const accountStatusRaw =
    typeof userDoc.accountStatus === 'string' ? userDoc.accountStatus.trim().toLowerCase() : undefined;
  const statusRaw =
    typeof userDoc.status === 'string' ? userDoc.status.trim().toLowerCase() : undefined;
  const isBlockedLifecycleStatus =
    statusRaw === 'pending' ||
    statusRaw === 'pending_approval' ||
    statusRaw === 'disabled' ||
    statusRaw === 'suspended' ||
    statusRaw === 'rejected' ||
    accountStatusRaw === 'pending_approval' ||
    accountStatusRaw === 'suspended' ||
    accountStatusRaw === 'rejected' ||
    userRoleRaw === 'pending';
  if (userDoc.active !== true || isBlockedLifecycleStatus) {
    return {
      ok: false,
      error: {
        status: 403,
        code: 'USER_INACTIVE_OR_PENDING',
        message:
          accountStatusRaw === 'rejected'
            ? 'Account request was rejected by an organisation Admin.'
            : accountStatusRaw === 'suspended'
              ? 'Account has been suspended by an organisation Admin.'
              : 'Account is inactive or pending admin approval.',
      },
    };
  }

  // Validate custom claim role format if present
  if (claimRoleRaw && claimRoleRaw !== 'admin' && claimRoleRaw !== 'salesman') {
    return {
      ok: false,
      error: {
        status: 403,
        code: 'ROLE_CONFLICT',
        message: 'Unrecognized role claim on authentication token.',
      },
    };
  }

  // Strict authoritative role resolution (NO OR bypasses):
  // - Admin requires: users/{uid}.role == 'admin' AND active admins/{uid} AND token claim role == 'admin'.
  // - Salesman requires: users/{uid}.role == 'salesman' AND NO admins/{uid} AND token claim is absent or 'salesman'.
  let resolvedRole: KaravaliRole;
  if (userRoleRaw === 'admin') {
    if (!hasAdminDoc || claimRoleRaw !== 'admin') {
      return {
        ok: false,
        error: {
          status: 403,
          code: 'ROLE_CONFLICT',
          message: 'Admin access requires matching admin claim, active admin profile, and admins directory record.',
        },
      };
    }
    if (adminDoc?.active === false) {
      return {
        ok: false,
        error: {
          status: 403,
          code: 'ADMIN_INACTIVE',
          message: 'Admin directory record is inactive. Ask an active Admin to re-provision this account.',
        },
      };
    }
    resolvedRole = 'admin';
  } else if (userRoleRaw === 'salesman') {
    if (hasAdminDoc || (claimRoleRaw && claimRoleRaw !== 'salesman')) {
      return {
        ok: false,
        error: {
          status: 403,
          code: 'ROLE_CONFLICT',
          message: 'Conflicting admin and salesman role records or claims detected for user.',
        },
      };
    }
    resolvedRole = 'salesman';
  } else {
    return {
      ok: false,
      error: {
        status: 403,
        code: 'USER_INACTIVE_OR_PENDING',
        message: 'Account does not have an approved Karavali Field role.',
      },
    };
  }

  const orgResolution = resolveAuthoritativeOrganizationId({
    userDocOrgId: userDoc.organizationId,
    adminDocOrgId: adminDoc?.organizationId,
    tokenClaimOrgId: decoded.organizationId,
    fallbackOrgId: DEFAULT_ORGANIZATION_ID,
  });
  if (!orgResolution.ok) {
    return {
      ok: false,
      error: {
        status: 403,
        code: 'ORGANIZATION_MISMATCH',
        message: orgResolution.message,
      },
    };
  }

  return {
    ok: true,
    actor: {
      uid,
      email: String(userDoc.email || decoded.email || '').trim(),
      displayName: String(userDoc.name || userDoc.displayName || decoded.name || uid).trim(),
      role: resolvedRole,
      active: true,
      organizationId: orgResolution.organizationId,
      assignedRouteIds: Array.isArray(userDoc.assignedRouteIds)
        ? userDoc.assignedRouteIds.filter((r): r is string => typeof r === 'string')
        : undefined,
    },
  };
}

export function requireFirebaseIdentity(getVerifier: () => TokenVerifier) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const extracted = extractBearerToken(req.headers.authorization);
    if (!extracted.ok) {
      res.status(extracted.error.status).json({
        ok: false,
        code: extracted.error.code,
        message: extracted.error.message,
      });
      return;
    }

    try {
      const verifier = getVerifier();
      const decoded = await verifier.verifyIdToken(extracted.token, true);
      if (decoded.disabled === true) {
        res.status(401).json({
          ok: false,
          code: 'AUTH_USER_DISABLED',
          message: 'User account is disabled.',
        });
        return;
      }
      req.firebaseToken = decoded;
      next();
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      res.status(mapped.status).json({
        ok: false,
        code: mapped.code,
        message: mapped.message,
      });
    }
  };
}

export function requireActiveKaravaliUser(getDataReader: () => ServerDataReader) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.firebaseToken) {
      res.status(401).json({
        ok: false,
        code: 'AUTH_TOKEN_MISSING',
        message: 'Verified Firebase identity is required.',
      });
      return;
    }
    try {
      const resolved = await resolveKaravaliActor(req.firebaseToken, getDataReader());
      if (!resolved.ok) {
        res.status(resolved.error.status).json({
          ok: false,
          code: resolved.error.code,
          message: resolved.error.message,
        });
        return;
      }
      req.karavaliActor = resolved.actor;
      next();
    } catch {
      res.status(503).json({
        ok: false,
        code: 'DIRECTORY_UNAVAILABLE',
        message: 'Unable to verify Karavali Field user authorization right now.',
      });
    }
  };
}

export function requireKaravaliRole(allowedRoles: ReadonlyArray<KaravaliRole>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.karavaliActor) {
      res.status(401).json({
        ok: false,
        code: 'AUTH_TOKEN_MISSING',
        message: 'Authenticated Karavali Field user is required.',
      });
      return;
    }
    if (!allowedRoles.includes(req.karavaliActor.role)) {
      res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        message: `Role "${req.karavaliActor.role}" is not permitted to perform this action.`,
      });
      return;
    }
    next();
  };
}
