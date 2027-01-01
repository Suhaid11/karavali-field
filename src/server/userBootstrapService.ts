/**
 * Server-Side Idempotent User Profile Bootstrap Service (`POST /api/auth/bootstrap`).
 *
 * Security & Reliability Invariants:
 * - Derives `uid`, `email`, `displayName`, `photoUrl`, and `authProvider` strictly from the
 *   verified Firebase Auth ID token (and optional Firebase Admin Auth user record).
 * - NEVER trusts client-supplied `uid`, `email`, `organizationId`, `role`, `active`, or `accountStatus`.
 * - Assigns new accounts to the server-configured trusted organisation (`DEFAULT_ORGANIZATION_ID`)
 *   as safe pending Salesmen (`role: 'salesman'`, `active: false`, `accountStatus: 'pending_approval'`).
 * - Idempotent: repeated logins NEVER create duplicates and NEVER overwrite existing Admin,
 *   active Salesman, suspended, or rejected accounts — only safe metadata (`lastLoginAt`, `updatedAt`,
 *   and backfilling blank `photoUrl`/`authProvider`) is refreshed.
 */

import {
  DEFAULT_ORGANIZATION_ID,
  normalizeOrganizationId,
  resolveAuthoritativeOrganizationId,
} from '../utils/organization.ts';
import { normalizeAccountStatus } from '../utils/teamManagement.ts';
import type { UserProfileRole } from '../types.ts';
import type { VerifiedFirebaseToken } from './authMiddleware.ts';
import type { ServerDataReader } from './firebaseAdmin.ts';
import { TrustedApiError } from './trustedPostingService.ts';

export type BootstrapAccountState =
  | 'authorized_admin'
  | 'authorized_salesman'
  | 'pending_approval'
  | 'suspended'
  | 'rejected'
  | 'access_denied';

export interface BootstrapAuthUserLookup {
  getUser(uid: string): Promise<{
    uid: string;
    email?: string;
    displayName?: string;
    photoURL?: string;
    disabled?: boolean;
    emailVerified?: boolean;
  }>;
}

export interface BootstrappedUserProfileDto {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  role: UserProfileRole;
  active: boolean;
  accountStatus: 'pending_approval' | 'active' | 'suspended' | 'rejected';
  organizationId: string;
  authProvider: string;
  photoUrl?: string;
  rejectionReason?: string;
  createdAtIso: string;
  lastLoginAtIso: string;
}

export interface BootstrapUserResult {
  ok: true;
  created: boolean;
  state: BootstrapAccountState;
  routingDestination: BootstrapAccountState;
  reason?: string;
  profile: BootstrappedUserProfileDto;
}

interface StoredBootstrapUserDoc {
  uid?: string;
  email?: string;
  displayName?: string;
  name?: string;
  phone?: string;
  role?: string;
  active?: boolean;
  accountStatus?: string;
  organizationId?: string;
  assignedWarehouseId?: string;
  approvedByUid?: string;
  approvedAt?: unknown;
  rejectedByUid?: string;
  rejectedAt?: unknown;
  rejectionReason?: string;
  photoUrl?: string;
  authProvider?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  lastLoginAt?: unknown;
  [key: string]: unknown;
}

// Per-UID in-process lock so concurrent bootstrap calls for the same UID execute serially
// without duplicate creations or clobbered updates.
const inFlightBootstrapByUid = new Map<string, Promise<unknown>>();

function withUidLock<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  const prev = inFlightBootstrapByUid.get(uid) ?? Promise.resolve();
  const next = prev.then(fn);
  const tracked = next
    .catch(() => undefined)
    .finally(() => {
      if (inFlightBootstrapByUid.get(uid) === tracked) {
        inFlightBootstrapByUid.delete(uid);
      }
    });
  inFlightBootstrapByUid.set(uid, tracked);
  return next;
}

function toIsoStringSafe(raw: unknown, fallbackIso: string): string {
  if (!raw) return fallbackIso;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }
  if (typeof raw === 'string') {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof raw === 'object' && raw !== null && 'toDate' in raw) {
    try {
      const d = (raw as { toDate: () => Date }).toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) return d.toISOString();
    } catch {
      // ignore invalid Timestamp-like objects
    }
  }
  return fallbackIso;
}

function sanitizeSafePhotoUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 300);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

function normalizeStoredProfileRole(raw: unknown): UserProfileRole {
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (normalized === 'admin') return 'admin';
  if (normalized === 'salesman') return 'salesman';
  return 'pending';
}

export async function bootstrapAuthenticatedUser(params: {
  decoded: VerifiedFirebaseToken;
  dataReader: ServerDataReader;
  authUserLookup?: BootstrapAuthUserLookup;
  defaultOrganizationId?: string;
  nowMs?: number;
}): Promise<BootstrapUserResult> {
  const uid = typeof params.decoded.uid === 'string' ? params.decoded.uid.trim() : '';
  if (!uid) {
    throw new TrustedApiError(401, 'AUTH_TOKEN_INVALID', 'Verified token is missing a valid uid.');
  }
  return withUidLock(uid, () => runBootstrapAuthenticatedUser(uid, params));
}

async function runBootstrapAuthenticatedUser(
  uid: string,
  params: {
    decoded: VerifiedFirebaseToken;
    dataReader: ServerDataReader;
    authUserLookup?: BootstrapAuthUserLookup;
    defaultOrganizationId?: string;
    nowMs?: number;
  },
): Promise<BootstrapUserResult> {
  const { decoded, dataReader, authUserLookup } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nowDate = new Date(nowMs);
  const nowIso = nowDate.toISOString();
  const trustedDefaultOrgId =
    normalizeOrganizationId(params.defaultOrganizationId) ?? DEFAULT_ORGANIZATION_ID;

  if (decoded.disabled === true) {
    throw new TrustedApiError(401, 'AUTH_USER_DISABLED', 'User account is disabled.');
  }

  if (decoded.email_verified === false) {
    throw new TrustedApiError(
      403,
      'EMAIL_NOT_VERIFIED',
      'A verified email address is required before registering your Karavali Field profile.',
    );
  }

  if (!dataReader.setDoc) {
    throw new TrustedApiError(
      503,
      'BOOTSTRAP_WRITER_UNAVAILABLE',
      'Server profile writer is unavailable for user bootstrap.',
    );
  }

  // Optional enrichment from Firebase Admin Auth when available
  let authUser: {
    email?: string;
    displayName?: string;
    photoURL?: string;
    disabled?: boolean;
  } | null = null;
  if (authUserLookup) {
    try {
      authUser = await authUserLookup.getUser(uid);
      if (authUser.disabled) {
        throw new TrustedApiError(401, 'AUTH_USER_DISABLED', 'User account is disabled.');
      }
    } catch (err) {
      if (err instanceof TrustedApiError) throw err;
      // Non-fatal: verified ID token already contains authoritative uid/email/name
      authUser = null;
    }
  }

  const verifiedEmail = String(decoded.email || authUser?.email || '').trim();
  if (!verifiedEmail) {
    throw new TrustedApiError(
      422,
      'AUTH_EMAIL_MISSING',
      'Authenticated Google account does not include an email address.',
    );
  }

  const verifiedDisplayName = String(
    decoded.name || authUser?.displayName || verifiedEmail.split('@')[0] || 'User',
  )
    .trim()
    .slice(0, 100);
  const verifiedPhotoUrl = sanitizeSafePhotoUrl(decoded.picture || authUser?.photoURL);
  const authProvider = String(decoded.firebase?.sign_in_provider || 'google.com').trim().slice(0, 40);

  const [existingUserDoc, existingAdminDoc] = await Promise.all([
    dataReader.getDoc<StoredBootstrapUserDoc>('users', uid),
    dataReader.getDoc<Record<string, unknown>>('admins', uid),
  ]);

  // Branch A: Brand-new or missing Firestore profile -> create safe UNASSIGNED pending-access record ONLY
  // Does NOT assume Salesman or Admin role; carries zero effective business permissions until Admin assigns a role.
  if (!existingUserDoc) {
    // Reject if token explicitly carries a different non-default organisation claim
    const tokenOrg = normalizeOrganizationId(decoded.organizationId);
    if (tokenOrg && tokenOrg !== trustedDefaultOrgId) {
      return {
        ok: true,
        created: false,
        state: 'access_denied',
        routingDestination: 'access_denied',
        reason: `Account token belongs to organisation "${tokenOrg}", which does not match "${trustedDefaultOrgId}".`,
        profile: {
          uid,
          email: verifiedEmail,
          displayName: verifiedDisplayName,
          phone: '',
          role: 'pending',
          active: false,
          accountStatus: 'pending_approval',
          organizationId: tokenOrg,
          authProvider,
          ...(verifiedPhotoUrl ? { photoUrl: verifiedPhotoUrl } : {}),
          createdAtIso: nowIso,
          lastLoginAtIso: nowIso,
        },
      };
    }

    const newProfile: Record<string, unknown> = {
      uid,
      email: verifiedEmail,
      displayName: verifiedDisplayName,
      phone: '',
      role: 'pending',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: trustedDefaultOrgId,
      authProvider,
      ...(verifiedPhotoUrl ? { photoUrl: verifiedPhotoUrl } : {}),
      createdAt: nowDate,
      updatedAt: nowDate,
      lastLoginAt: nowDate,
    };

    await dataReader.setDoc('users', uid, newProfile);

    return {
      ok: true,
      created: true,
      state: 'pending_approval',
      routingDestination: 'pending_approval',
      profile: {
        uid,
        email: verifiedEmail,
        displayName: verifiedDisplayName,
        phone: '',
        role: 'pending',
        active: false,
        accountStatus: 'pending_approval',
        organizationId: trustedDefaultOrgId,
        authProvider,
        ...(verifiedPhotoUrl ? { photoUrl: verifiedPhotoUrl } : {}),
        createdAtIso: nowIso,
        lastLoginAtIso: nowIso,
      },
    };
  }

  // Branch B: Existing Firestore profile -> NEVER overwrite role, active, accountStatus, or organizationId!
  const existingRole: UserProfileRole = normalizeStoredProfileRole(existingUserDoc.role);
  const existingActive = existingRole === 'pending' ? false : existingUserDoc.active === true;
  const existingAccountStatus = normalizeAccountStatus(
    existingUserDoc.accountStatus,
    existingActive,
    existingRole,
  );
  const existingDisplayName = String(
    existingUserDoc.displayName || existingUserDoc.name || verifiedDisplayName,
  )
    .trim()
    .slice(0, 100);
  const existingPhone = String(existingUserDoc.phone || '').slice(0, 20);
  const existingPhotoUrl = sanitizeSafePhotoUrl(existingUserDoc.photoUrl) || verifiedPhotoUrl;
  const existingRejectionReason =
    typeof existingUserDoc.rejectionReason === 'string' && existingUserDoc.rejectionReason.trim()
      ? existingUserDoc.rejectionReason.trim()
      : undefined;

  const orgResolution = resolveAuthoritativeOrganizationId({
    userDocOrgId: existingUserDoc.organizationId,
    adminDocOrgId: existingAdminDoc?.organizationId,
    tokenClaimOrgId: decoded.organizationId,
    fallbackOrgId: trustedDefaultOrgId,
  });

  const resolvedOrgId = orgResolution.ok
    ? orgResolution.organizationId
    : normalizeOrganizationId(existingUserDoc.organizationId) ?? trustedDefaultOrgId;

  // Update safe non-privilege login metadata ONLY (preserving every existing role/status/org field)
  const updatedRecord: Record<string, unknown> = {
    ...existingUserDoc,
    uid,
    email: String(existingUserDoc.email || verifiedEmail).trim(),
    displayName: existingDisplayName,
    phone: existingPhone,
    role: existingRole,
    active: existingUserDoc.active === true && existingRole !== 'pending',
    accountStatus: existingAccountStatus,
    organizationId: normalizeOrganizationId(existingUserDoc.organizationId) ?? trustedDefaultOrgId,
    authProvider: String(existingUserDoc.authProvider || authProvider).slice(0, 40),
    ...(existingPhotoUrl ? { photoUrl: existingPhotoUrl } : {}),
    createdAt: existingUserDoc.createdAt ?? nowDate,
    updatedAt: nowDate,
    lastLoginAt: nowDate,
  };
  await dataReader.setDoc('users', uid, updatedRecord);

  const createdAtIso = toIsoStringSafe(existingUserDoc.createdAt, nowIso);
  const profileDto: BootstrappedUserProfileDto = {
    uid,
    email: String(updatedRecord.email),
    displayName: existingDisplayName,
    phone: existingPhone,
    role: existingRole,
    active: existingRole !== 'pending' && existingActive && existingAccountStatus === 'active',
    accountStatus: existingAccountStatus,
    organizationId: resolvedOrgId,
    authProvider: String(updatedRecord.authProvider),
    ...(existingPhotoUrl ? { photoUrl: existingPhotoUrl } : {}),
    ...(existingRejectionReason ? { rejectionReason: existingRejectionReason } : {}),
    createdAtIso,
    lastLoginAtIso: nowIso,
  };

  if (!orgResolution.ok) {
    return {
      ok: true,
      created: false,
      state: 'access_denied',
      routingDestination: 'access_denied',
      reason: orgResolution.message,
      profile: profileDto,
    };
  }

  if (existingAccountStatus === 'rejected') {
    return {
      ok: true,
      created: false,
      state: 'rejected',
      routingDestination: 'rejected',
      reason: existingRejectionReason || 'Account request was rejected by an organisation Admin.',
      profile: profileDto,
    };
  }

  if (existingAccountStatus === 'suspended') {
    return {
      ok: true,
      created: false,
      state: 'suspended',
      routingDestination: 'suspended',
      reason: 'Account has been suspended by an organisation Admin.',
      profile: profileDto,
    };
  }

  if (existingRole === 'pending') {
    return {
      ok: true,
      created: false,
      state: 'pending_approval',
      routingDestination: 'pending_approval',
      profile: profileDto,
    };
  }

  if (existingRole === 'admin') {
    const claimRole =
      typeof decoded.role === 'string' ? decoded.role.trim().toLowerCase() : null;
    const adminDocActive = existingAdminDoc !== null && existingAdminDoc.active !== false;
    if (!existingActive || existingAccountStatus !== 'active') {
      return {
        ok: true,
        created: false,
        state: 'suspended',
        routingDestination: 'suspended',
        reason: 'Admin account is inactive.',
        profile: profileDto,
      };
    }
    if (!adminDocActive || claimRole !== 'admin') {
      return {
        ok: true,
        created: false,
        state: 'access_denied',
        routingDestination: 'access_denied',
        reason:
          'Admin access requires matching custom claim { role: "admin" } and active admins/{uid} record.',
        profile: profileDto,
      };
    }
    return {
      ok: true,
      created: false,
      state: 'authorized_admin',
      routingDestination: 'authorized_admin',
      profile: profileDto,
    };
  }

  // Salesman role
  if (existingActive && existingAccountStatus === 'active') {
    return {
      ok: true,
      created: false,
      state: 'authorized_salesman',
      routingDestination: 'authorized_salesman',
      profile: profileDto,
    };
  }

  return {
    ok: true,
    created: false,
    state: 'pending_approval',
    routingDestination: 'pending_approval',
    profile: profileDto,
  };
}
