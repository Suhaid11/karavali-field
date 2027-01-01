/**
 * Phase 5.9 — Firestore Error Classification, Admin Provisioning Diagnostics,
 * and Secret-Safe System Diagnostics Helpers.
 *
 * SECURITY INVARIANT:
 * Never expose Firebase API keys, ID tokens, access tokens, refresh tokens,
 * service-account credentials, or private financial/contact secrets.
 */

import {
  DEFAULT_ORGANIZATION_ID,
  normalizeOrganizationId,
  resolveAuthoritativeOrganizationId,
} from './organization.ts';

export type DataLoadStateKind =
  | 'loading'
  | 'loaded_records'
  | 'loaded_empty'
  | 'permission_denied'
  | 'auth_expired'
  | 'org_membership_missing'
  | 'wrong_project'
  | 'missing_index'
  | 'network_unavailable'
  | 'trusted_server_unavailable'
  | 'preview_local';

export type DataOriginSource = 'server' | 'cache' | 'local' | 'none';

export interface CollectionDiagnosticEntry {
  collectionPath: string;
  queryScope: string;
  state: DataLoadStateKind;
  docCount: number;
  dataSource: DataOriginSource;
  errorCode: string | null;
  errorMessage: string | null;
  recoveryHint: string | null;
  lastSyncMs: number | null;
}

export interface ClassifiedFirestoreError {
  state: DataLoadStateKind;
  code: string;
  message: string;
  recoveryHint: string;
}

export function extractErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const raw = (error as { code?: unknown }).code;
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim();
    }
  }
  return '';
}

export function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message ?? '');
  }
  return typeof error === 'string' ? error : '';
}

/**
 * Classifies any Firestore, Auth, or Trusted API failure into one of the
 * explicit Phase 5.9 failure states so the UI NEVER silently replaces errors
 * with empty lists.
 */
export function classifyFirestoreError(
  error: unknown,
  context?: {
    expectedProjectId?: string;
    actualProjectId?: string;
    isOffline?: boolean;
    httpStatus?: number;
  },
): ClassifiedFirestoreError {
  if (
    context?.expectedProjectId &&
    context?.actualProjectId &&
    context.expectedProjectId !== context.actualProjectId
  ) {
    return {
      state: 'wrong_project',
      code: 'WRONG_FIREBASE_PROJECT',
      message: `Connected to Firebase project "${context.actualProjectId}" instead of expected "${context.expectedProjectId}".`,
      recoveryHint:
        'Verify the deployed build and Firebase configuration point to the same production project.',
    };
  }

  const rawCode = extractErrorCode(error).toLowerCase();
  const rawMsg = extractErrorMessage(error);
  const msgLower = rawMsg.toLowerCase();

  if (
    context?.httpStatus === 503 ||
    rawCode === 'trusted_posting_unavailable' ||
    msgLower.includes('trusted_posting_unavailable') ||
    msgLower.includes('live_disabled')
  ) {
    return {
      state: 'trusted_server_unavailable',
      code: rawCode || 'trusted_posting_unavailable',
      message: 'Trusted server posting API is unavailable (503 / live_disabled).',
      recoveryHint:
        'Financial posting endpoints stay disabled in deployed mode until trusted backend activation is approved.',
    };
  }

  if (
    rawCode === 'organization_mismatch' ||
    rawCode === 'org_membership_missing' ||
    msgLower.includes('organization_mismatch') ||
    msgLower.includes('organisation mismatch')
  ) {
    return {
      state: 'org_membership_missing',
      code: rawCode || 'org_membership_missing',
      message: 'Organisation membership is missing or mismatched for this account.',
      recoveryHint:
        'Ask an active Admin to provision your account with the correct organisation ID, then refresh permissions.',
    };
  }

  if (
    rawCode === 'permission-denied' ||
    rawCode === 'firestore/permission-denied' ||
    rawCode === 'role_forbidden' ||
    rawCode === 'role_conflict' ||
    msgLower.includes('missing or insufficient permissions') ||
    msgLower.includes('permission-denied')
  ) {
    return {
      state: 'permission_denied',
      code: rawCode || 'permission-denied',
      message: 'Firestore denied access to this collection.',
      recoveryHint:
        'Verify your account has the required custom role claim, active users/{uid} profile, admins/{uid} record (for Admins), and matching organisation ID, then click Refresh Permissions.',
    };
  }

  if (
    rawCode === 'unauthenticated' ||
    rawCode === 'auth/id-token-expired' ||
    rawCode === 'auth/user-token-expired' ||
    rawCode === 'auth/id-token-revoked' ||
    rawCode === 'auth_token_expired' ||
    rawCode === 'auth_token_missing' ||
    msgLower.includes('token expired') ||
    msgLower.includes('unauthenticated')
  ) {
    return {
      state: 'auth_expired',
      code: rawCode || 'unauthenticated',
      message: 'Authentication session is missing or expired.',
      recoveryHint: 'Sign out and sign in again, or click Refresh Permissions to renew your token.',
    };
  }

  if (
    rawCode === 'failed-precondition' ||
    rawCode === 'firestore/failed-precondition' ||
    msgLower.includes('requires an index') ||
    msgLower.includes('composite index')
  ) {
    return {
      state: 'missing_index',
      code: rawCode || 'failed-precondition',
      message: 'A required Firestore composite index is missing for this query.',
      recoveryHint:
        'Deploy firestore.indexes.json to the active Firebase project or create the required composite index.',
    };
  }

  if (
    context?.isOffline ||
    rawCode === 'unavailable' ||
    rawCode === 'firestore/unavailable' ||
    rawCode === 'auth/network-request-failed' ||
    msgLower.includes('client is offline') ||
    msgLower.includes('failed to fetch') ||
    msgLower.includes('network error')
  ) {
    return {
      state: 'network_unavailable',
      code: rawCode || 'unavailable',
      message: 'Network or Firestore service is currently unreachable.',
      recoveryHint:
        'Check internet connectivity and confirm Firestore is reachable from this device.',
    };
  }

  return {
    state: 'network_unavailable',
    code: rawCode || 'firestore_error',
    message: rawMsg || 'Unexpected Firestore query failure.',
    recoveryHint: 'Inspect System Diagnostics and retry the Firestore query.',
  };
}

export type AdminProvisioningIssueCode =
  | 'missing_auth_identity'
  | 'email_not_verified'
  | 'missing_user_profile'
  | 'inactive_user_profile'
  | 'missing_custom_claim'
  | 'missing_admin_record'
  | 'inactive_admin_record'
  | 'organization_mismatch'
  | 'role_conflict';

export interface AdminProvisioningIssue {
  code: AdminProvisioningIssueCode;
  title: string;
  detail: string;
  action: string;
}

export interface AdminProvisioningInput {
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  tokenClaimRole: string | null;
  tokenClaimOrgId?: string | null;
  userDoc: {
    role?: string;
    active?: boolean;
    organizationId?: string;
  } | null;
  adminDoc: {
    uid?: string;
    active?: boolean;
    organizationId?: string;
  } | null;
  bootstrapAdminEmail?: string;
}

export interface AdminProvisioningDiagnosis {
  isFullyProvisionedAdmin: boolean;
  isBootstrapAdmin: boolean;
  resolvedRole: 'admin' | 'salesman' | 'unprovisioned';
  organizationId: string | null;
  organizationSource: 'explicit' | 'legacy_default' | 'mismatch';
  tokenClaimRole: string | null;
  tokenClaimOrgId: string | null;
  hasUserProfile: boolean;
  userProfileActive: boolean | null;
  userProfileRole: string | null;
  hasAdminRecord: boolean;
  adminRecordActive: boolean | null;
  issues: AdminProvisioningIssue[];
}

/**
 * Inspects all 5 Admin access prerequisites (Auth identity, email verification,
 * custom claim `{ role: 'admin' }`, active `admins/{uid}` document, active
 * `users/{uid}` profile, and matching `organizationId`) and reports exact
 * actionable failures instead of letting the UI show a misleading blank screen.
 */
export function diagnoseAdminProvisioning(
  input: AdminProvisioningInput,
): AdminProvisioningDiagnosis {
  const issues: AdminProvisioningIssue[] = [];
  const normalizedEmail = (input.email ?? '').trim().toLowerCase();
  const normalizedBootstrap = (input.bootstrapAdminEmail ?? '').trim().toLowerCase();
  const isBootstrapAdmin = Boolean(
    input.uid &&
      input.emailVerified &&
      normalizedEmail &&
      normalizedBootstrap &&
      normalizedEmail === normalizedBootstrap,
  );

  const tokenClaimRole =
    typeof input.tokenClaimRole === 'string' && input.tokenClaimRole.trim()
      ? input.tokenClaimRole.trim().toLowerCase()
      : null;
  const tokenClaimOrgId = normalizeOrganizationId(input.tokenClaimOrgId);
  const userProfileRole =
    typeof input.userDoc?.role === 'string' && input.userDoc.role.trim()
      ? input.userDoc.role.trim().toLowerCase()
      : null;
  const hasUserProfile = input.userDoc !== null;
  const userProfileActive = hasUserProfile ? input.userDoc?.active === true : null;
  const hasAdminRecord = input.adminDoc !== null;
  const adminRecordActive = hasAdminRecord ? input.adminDoc?.active !== false : null;

  if (!input.uid) {
    issues.push({
      code: 'missing_auth_identity',
      title: 'Not signed in',
      detail: 'No authenticated Firebase user session is active.',
      action: 'Sign in with your verified Google or email account.',
    });
    return {
      isFullyProvisionedAdmin: false,
      isBootstrapAdmin: false,
      resolvedRole: 'unprovisioned',
      organizationId: null,
      organizationSource: 'mismatch',
      tokenClaimRole,
      tokenClaimOrgId,
      hasUserProfile,
      userProfileActive,
      userProfileRole,
      hasAdminRecord,
      adminRecordActive,
      issues,
    };
  }

  if (!input.emailVerified) {
    issues.push({
      code: 'email_not_verified',
      title: 'Email address not verified',
      detail: 'Firestore rules require a verified Firebase Auth email token.',
      action: 'Verify your email address and sign in again.',
    });
  }

  if (!hasUserProfile) {
    issues.push({
      code: 'missing_user_profile',
      title: 'Missing users/{uid} profile',
      detail: `No Firestore profile document exists at users/${input.uid}.`,
      action: 'Ask an active Admin to provision your user profile for the organisation.',
    });
  } else if (userProfileActive !== true) {
    issues.push({
      code: 'inactive_user_profile',
      title: 'Inactive user profile',
      detail: `users/${input.uid} is marked inactive (active != true).`,
      action: 'Ask an active Admin to activate your account in Team Management.',
    });
  }

  const orgResolution = resolveAuthoritativeOrganizationId({
    userDocOrgId: input.userDoc?.organizationId,
    adminDocOrgId: input.adminDoc?.organizationId,
    tokenClaimOrgId: input.tokenClaimOrgId,
    fallbackOrgId: DEFAULT_ORGANIZATION_ID,
  });

  if (!orgResolution.ok) {
    issues.push({
      code: 'organization_mismatch',
      title: 'Organisation mismatch',
      detail: orgResolution.message,
      action:
        'Re-provision this user through the server Admin provisioning workflow so users/{uid}, admins/{uid}, and token claims share the same organizationId.',
    });
  }

  const intendsAdmin =
    userProfileRole === 'admin' ||
    tokenClaimRole === 'admin' ||
    hasAdminRecord ||
    isBootstrapAdmin;

  if (intendsAdmin) {
    if (tokenClaimRole !== 'admin' && !isBootstrapAdmin) {
      issues.push({
        code: 'missing_custom_claim',
        title: 'Missing Admin custom Auth claim',
        detail:
          'Your Firebase Auth ID token does not carry custom claim { "role": "admin" }. Firestore will reject Admin collection queries.',
        action:
          'Have an authorised Admin run server-side Admin provisioning, then click "Refresh Permissions" to force-refresh your ID token.',
      });
    }

    if (!hasAdminRecord && !isBootstrapAdmin) {
      issues.push({
        code: 'missing_admin_record',
        title: 'Missing admins/{uid} directory record',
        detail: `No Admin directory document exists at admins/${input.uid}.`,
        action: 'Provision this Admin through the server-side Admin workflow.',
      });
    } else if (hasAdminRecord && adminRecordActive === false) {
      issues.push({
        code: 'inactive_admin_record',
        title: 'Inactive admins/{uid} record',
        detail: `admins/${input.uid} exists but active is false.`,
        action: 'Re-activate the Admin record or demote the user cleanly to Salesman.',
      });
    }

    if (userProfileRole && userProfileRole !== 'admin' && !isBootstrapAdmin) {
      issues.push({
        code: 'role_conflict',
        title: 'Conflicting Admin and Salesman role records',
        detail: `users/${input.uid}.role is "${userProfileRole}", which conflicts with Admin claim or admins/${input.uid}.`,
        action: 'Re-run Admin provisioning so role, admins/{uid}, and custom claim agree.',
      });
    }
  } else if (userProfileRole === 'salesman') {
    if (tokenClaimRole && tokenClaimRole !== 'salesman') {
      issues.push({
        code: 'role_conflict',
        title: 'Conflicting token claim for Salesman',
        detail: `Token claim role "${tokenClaimRole}" conflicts with users/${input.uid}.role="salesman".`,
        action: 'Re-provision user role and force-refresh the ID token.',
      });
    }
  } else if (userProfileRole === 'pending') {
    if (userProfileActive === true) {
      issues.push({
        code: 'role_conflict',
        title: 'Conflicting unassigned pending role marked active',
        detail: `users/${input.uid} has role="pending" but active=true. An unassigned account cannot hold operational permissions.`,
        action: 'Assign the user to Salesman or Admin in Team Management, or mark active=false.',
      });
    }
  }

  const isFullyProvisionedAdmin =
    Boolean(input.uid && input.emailVerified && orgResolution.ok) &&
    (isBootstrapAdmin ||
      (tokenClaimRole === 'admin' &&
        hasAdminRecord &&
        adminRecordActive === true &&
        hasUserProfile &&
        userProfileActive === true &&
        userProfileRole === 'admin'));

  const isFullyProvisionedSalesman =
    Boolean(input.uid && input.emailVerified && orgResolution.ok) &&
    !isBootstrapAdmin &&
    !hasAdminRecord &&
    hasUserProfile &&
    userProfileActive === true &&
    userProfileRole === 'salesman' &&
    (!tokenClaimRole || tokenClaimRole === 'salesman');

  const resolvedRole: 'admin' | 'salesman' | 'unprovisioned' = isFullyProvisionedAdmin
    ? 'admin'
    : isFullyProvisionedSalesman
      ? 'salesman'
      : 'unprovisioned';

  return {
    isFullyProvisionedAdmin,
    isBootstrapAdmin,
    resolvedRole,
    organizationId: orgResolution.ok ? orgResolution.organizationId : null,
    organizationSource: orgResolution.ok ? orgResolution.source : 'mismatch',
    tokenClaimRole,
    tokenClaimOrgId,
    hasUserProfile,
    userProfileActive,
    userProfileRole,
    hasAdminRecord,
    adminRecordActive,
    issues,
  };
}

const SENSITIVE_KEY_PATTERN =
  /(apikey|api_key|token|secret|password|authorization|credential|privatekey|private_key)/i;

/**
 * Strips any secret-like keys before exposing diagnostic objects to UI or logs.
 */
export function sanitizeDiagnosticsPayload<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeDiagnosticsPayload(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      continue;
    }
    out[k] = sanitizeDiagnosticsPayload(v);
  }
  return out as T;
}
