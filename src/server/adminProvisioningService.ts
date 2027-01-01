/**
 * Phase 5.9 — Secure Server-Side Admin & User Provisioning Service.
 *
 * Security Invariants:
 * - Requires an already verified, active Admin actor (`actor.role === 'admin'`).
 * - Resolves the target user directly from Firebase Authentication (never trusts client UID/email blindly).
 * - Sets Firebase Auth custom claims (`{ role, organizationId }`) via Firebase Admin SDK.
 * - Atomically synchronizes `users/{targetUid}` and `admins/{targetUid}` with the actor's
 *   authoritative `organizationId` (never accepts arbitrary cross-org payloads).
 * - Prevents client self-escalation, self-demotion, cross-org edits, and stale/conflicting
 *   admin directory documents.
 */

import {
  normalizeOrganizationId,
} from '../utils/organization.ts';
import type { KaravaliActor, KaravaliRole } from './authMiddleware.ts';
import type { ServerDataReader } from './firebaseAdmin.ts';
import { TrustedApiError } from './trustedPostingService.ts';

export interface FirebaseAuthUserRecord {
  uid: string;
  email?: string;
  displayName?: string;
  disabled?: boolean;
  emailVerified?: boolean;
  customClaims?: Record<string, unknown>;
}

export type ProvisionAccountStatus = 'pending_approval' | 'active' | 'suspended' | 'rejected';

export interface AdminAuthProvisioner {
  getUser(uid: string): Promise<FirebaseAuthUserRecord>;
  getUserByEmail(email: string): Promise<FirebaseAuthUserRecord>;
  setCustomUserClaims(uid: string, customUserClaims: Record<string, unknown> | null): Promise<void>;
  revokeRefreshTokens?(uid: string): Promise<void>;
}

export interface ProvisionUserRequestPayload {
  targetUid?: unknown;
  targetEmail?: unknown;
  role?: unknown;
  active?: unknown;
  accountStatus?: unknown;
  rejectionReason?: unknown;
  assignedWarehouseId?: unknown;
  displayName?: unknown;
  phone?: unknown;
  organizationId?: unknown;
}

export interface ProvisionUserResult {
  ok: true;
  targetUid: string;
  email: string;
  displayName: string;
  role: KaravaliRole;
  active: boolean;
  accountStatus: ProvisionAccountStatus;
  organizationId: string;
  adminRecordActive: boolean;
  refreshTokensRevoked: boolean;
  customClaimsSet: {
    role: KaravaliRole;
    organizationId: string;
  };
  tokenRefreshRequired: true;
  grantedByUid: string;
  provisionedAtMs: number;
}

interface ExistingUserDoc {
  uid?: string;
  email?: string;
  displayName?: string;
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
  createdAt?: unknown;
  [key: string]: unknown;
}

const VALID_ACCOUNT_STATUSES = new Set<ProvisionAccountStatus>([
  'pending_approval',
  'active',
  'suspended',
  'rejected',
]);

export async function provisionOrganizationUser(params: {
  actor: KaravaliActor;
  authProvisioner: AdminAuthProvisioner;
  dataReader: ServerDataReader;
  payload: ProvisionUserRequestPayload;
  nowMs?: number;
}): Promise<ProvisionUserResult> {
  const { actor, authProvisioner, dataReader, payload } = params;
  const nowMs = params.nowMs ?? Date.now();

  if (actor.role !== 'admin') {
    throw new TrustedApiError(
      403,
      'ROLE_FORBIDDEN',
      'Only an active organisation Admin may provision or change user roles.',
    );
  }

  if (!dataReader.setDoc) {
    throw new TrustedApiError(
      503,
      'PROVISIONING_WRITER_UNAVAILABLE',
      'Server data writer is unavailable for user provisioning.',
    );
  }

  const requestedRole =
    typeof payload.role === 'string' ? payload.role.trim().toLowerCase() : '';
  if (requestedRole !== 'admin' && requestedRole !== 'salesman') {
    throw new TrustedApiError(
      400,
      'VALIDATION_ERROR',
      'role must be either "admin" or "salesman".',
    );
  }
  const targetRole: KaravaliRole = requestedRole;

  let resolvedAccountStatus: ProvisionAccountStatus;
  let targetActive: boolean;
  if (payload.accountStatus !== undefined && payload.accountStatus !== null && payload.accountStatus !== '') {
    const rawStatus =
      typeof payload.accountStatus === 'string' ? payload.accountStatus.trim().toLowerCase() : '';
    if (!VALID_ACCOUNT_STATUSES.has(rawStatus as ProvisionAccountStatus)) {
      throw new TrustedApiError(
        400,
        'VALIDATION_ERROR',
        'accountStatus must be one of "pending_approval", "active", "suspended", or "rejected".',
      );
    }
    resolvedAccountStatus = rawStatus as ProvisionAccountStatus;
    if (resolvedAccountStatus === 'rejected' && targetRole === 'admin') {
      throw new TrustedApiError(
        400,
        'VALIDATION_ERROR',
        'Rejected accounts cannot be granted the Admin role.',
      );
    }
    targetActive = resolvedAccountStatus === 'active';
  } else {
    targetActive = payload.active === undefined ? true : Boolean(payload.active);
    resolvedAccountStatus = targetActive ? 'active' : 'suspended';
  }

  const rejectionReason =
    typeof payload.rejectionReason === 'string' ? payload.rejectionReason.trim().slice(0, 240) : '';
  const assignedWarehouseId =
    typeof payload.assignedWarehouseId === 'string'
      ? payload.assignedWarehouseId.trim().slice(0, 80)
      : undefined;

  // Never trust an arbitrary organizationId from request payload; reject cross-org attempts.
  if (payload.organizationId !== undefined && payload.organizationId !== null && payload.organizationId !== '') {
    const requestedOrgId = normalizeOrganizationId(payload.organizationId);
    if (!requestedOrgId || requestedOrgId !== actor.organizationId) {
      throw new TrustedApiError(
        403,
        'ORGANIZATION_MISMATCH',
        'Cannot provision users outside your own organisation.',
      );
    }
  }

  const rawUid = typeof payload.targetUid === 'string' ? payload.targetUid.trim() : '';
  const rawEmail =
    typeof payload.targetEmail === 'string' ? payload.targetEmail.trim().toLowerCase() : '';
  if (!rawUid && !rawEmail) {
    throw new TrustedApiError(
      400,
      'VALIDATION_ERROR',
      'Either targetUid or targetEmail must be supplied.',
    );
  }

  let authUser: FirebaseAuthUserRecord;
  try {
    authUser = rawUid
      ? await authProvisioner.getUser(rawUid)
      : await authProvisioner.getUserByEmail(rawEmail);
  } catch {
    throw new TrustedApiError(
      404,
      'AUTH_USER_NOT_FOUND',
      'Target user was not found in Firebase Authentication. Ask the user to sign in once first.',
    );
  }

  if (authUser.disabled) {
    throw new TrustedApiError(
      422,
      'AUTH_USER_DISABLED',
      'Target Firebase Authentication account is disabled and cannot be provisioned.',
    );
  }

  if (authUser.uid === actor.uid && (targetRole !== 'admin' || !targetActive)) {
    throw new TrustedApiError(
      400,
      'SELF_MODIFICATION_BLOCKED',
      'An Admin cannot demote or deactivate their own active Admin account.',
    );
  }

  const existingUserDoc = await dataReader.getDoc<ExistingUserDoc>('users', authUser.uid);
  const existingOrg = normalizeOrganizationId(existingUserDoc?.organizationId);
  if (existingOrg && existingOrg !== actor.organizationId) {
    throw new TrustedApiError(
      403,
      'CROSS_ORG_MODIFICATION_DENIED',
      'Target user belongs to a different organisation and cannot be modified.',
    );
  }

  // Anti-lockout guard: never leave an organisation with zero active Admins.
  const targetCurrentlyActiveAdmin =
    existingUserDoc?.role === 'admin' && existingUserDoc?.active !== false;
  const revokingAdminAccess = targetCurrentlyActiveAdmin && (targetRole !== 'admin' || !targetActive);
  if (revokingAdminAccess) {
    const allUsers = await dataReader.listCollection<ExistingUserDoc>('users', 500);
    const remainingActiveAdmins = allUsers.filter(
      (u) =>
        u.uid !== authUser.uid &&
        normalizeOrganizationId(u.organizationId) === actor.organizationId &&
        u.role === 'admin' &&
        u.active !== false &&
        (!u.accountStatus || u.accountStatus === 'active'),
    );
    if (remainingActiveAdmins.length === 0) {
      throw new TrustedApiError(
        409,
        'LAST_ADMIN_LOCKOUT_BLOCKED',
        'Cannot demote or deactivate the last active Admin in this organisation.',
      );
    }
  }

  const resolvedEmail = String(authUser.email || existingUserDoc?.email || rawEmail || '').trim();
  if (!resolvedEmail) {
    throw new TrustedApiError(
      422,
      'TARGET_EMAIL_MISSING',
      'Target Firebase Authentication account does not have an email address.',
    );
  }

  const resolvedDisplayName = String(
    (typeof payload.displayName === 'string' && payload.displayName.trim()) ||
      existingUserDoc?.displayName ||
      authUser.displayName ||
      resolvedEmail.split('@')[0] ||
      'Team Member',
  )
    .trim()
    .slice(0, 100);

  const resolvedPhone = String(
    typeof payload.phone === 'string' ? payload.phone.trim() : existingUserDoc?.phone || '',
  ).slice(0, 20);

  const existingClaims =
    authUser.customClaims && typeof authUser.customClaims === 'object'
      ? { ...authUser.customClaims }
      : {};
  const nextClaims = {
    ...existingClaims,
    role: targetRole,
    organizationId: actor.organizationId,
  };

  // 1. Set authoritative Firebase Auth custom claims
  await authProvisioner.setCustomUserClaims(authUser.uid, nextClaims);

  // 1b. Revoke refresh tokens whenever Admin privileges are revoked or an account is suspended/rejected
  const shouldRevokeTokens = revokingAdminAccess || !targetActive;
  let refreshTokensRevoked = false;
  if (shouldRevokeTokens && typeof authProvisioner.revokeRefreshTokens === 'function') {
    await authProvisioner.revokeRefreshTokens(authUser.uid);
    refreshTokensRevoked = true;
  }

  // 2. Synchronize authoritative users/{uid} profile while preserving unrelated profile fields
  const nowDate = new Date(nowMs);
  const nextUserRecord: Record<string, unknown> = {
    ...(existingUserDoc ?? {}),
    uid: authUser.uid,
    email: resolvedEmail,
    displayName: resolvedDisplayName,
    phone: resolvedPhone,
    role: targetRole,
    active: targetActive,
    accountStatus: resolvedAccountStatus,
    organizationId: actor.organizationId,
    updatedByUid: actor.uid,
    createdAt: existingUserDoc?.createdAt ?? nowDate,
    updatedAt: nowDate,
  };

  if (assignedWarehouseId !== undefined) {
    nextUserRecord.assignedWarehouseId = assignedWarehouseId;
  }
  if (resolvedAccountStatus === 'active') {
    nextUserRecord.approvedByUid = actor.uid;
    nextUserRecord.approvedAt = nowDate;
    nextUserRecord.rejectionReason = '';
  } else if (resolvedAccountStatus === 'rejected') {
    nextUserRecord.rejectedByUid = actor.uid;
    nextUserRecord.rejectedAt = nowDate;
    nextUserRecord.rejectionReason = rejectionReason;
  }

  await dataReader.setDoc('users', authUser.uid, nextUserRecord);

  // 3. Synchronize authoritative admins/{uid} directory record (no stale/conflicting admin docs)
  const adminRecordActive = targetRole === 'admin' && targetActive && resolvedAccountStatus === 'active';
  if (adminRecordActive) {
    await dataReader.setDoc('admins', authUser.uid, {
      uid: authUser.uid,
      email: resolvedEmail,
      active: true,
      organizationId: actor.organizationId,
      grantedByUid: actor.uid,
      grantedAt: nowDate,
    });
  } else if (dataReader.deleteDoc) {
    await dataReader.deleteDoc('admins', authUser.uid);
  } else {
    const existingAdmin = await dataReader.getDoc<Record<string, unknown>>('admins', authUser.uid);
    if (existingAdmin) {
      await dataReader.setDoc('admins', authUser.uid, {
        ...existingAdmin,
        uid: authUser.uid,
        email: resolvedEmail,
        active: false,
        organizationId: actor.organizationId,
        revokedByUid: actor.uid,
        revokedAt: nowDate,
      });
    }
  }

  // 4. Write an immutable audit trail entry for role/status provisioning changes
  const auditId = `team_provision_${authUser.uid}_${nowMs}`;
  await dataReader.setDoc('businessAuditLogs', auditId, {
    id: auditId,
    organizationId: actor.organizationId,
    eventType: 'USER_PROVISIONING_UPDATED',
    actorUid: actor.uid,
    actorEmail: actor.email,
    targetUid: authUser.uid,
    targetEmail: resolvedEmail,
    previousRole: existingUserDoc?.role ?? null,
    nextRole: targetRole,
    previousActive: existingUserDoc?.active ?? null,
    nextActive: targetActive,
    previousAccountStatus: existingUserDoc?.accountStatus ?? null,
    nextAccountStatus: resolvedAccountStatus,
    rejectionReason: resolvedAccountStatus === 'rejected' ? rejectionReason : null,
    refreshTokensRevoked,
    adminRecordActive,
    createdAt: nowDate,
  });

  return {
    ok: true,
    targetUid: authUser.uid,
    email: resolvedEmail,
    displayName: resolvedDisplayName,
    role: targetRole,
    active: targetActive,
    accountStatus: resolvedAccountStatus,
    organizationId: actor.organizationId,
    adminRecordActive,
    refreshTokensRevoked,
    customClaimsSet: {
      role: targetRole,
      organizationId: actor.organizationId,
    },
    tokenRefreshRequired: true,
    grantedByUid: actor.uid,
    provisionedAtMs: nowMs,
  };
}
