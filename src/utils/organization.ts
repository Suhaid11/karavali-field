/**
 * Phase 5.9 — Shared Organisation Boundary & Shop Visibility Helpers.
 *
 * Pure module (zero browser/DOM or Firebase SDK imports) so it can be shared
 * identically between the React frontend, Express trusted server, migration
 * scripts, and unit/emulator tests.
 */

import type { Shop, ShopStatus } from '../types.ts';

export const DEFAULT_ORGANIZATION_ID = 'org_karavali_default';
export const ORGANIZATION_ID_REGEX = /^[a-zA-Z0-9_-]{3,80}$/;

export function isValidOrganizationId(value: unknown): value is string {
  return typeof value === 'string' && ORGANIZATION_ID_REGEX.test(value.trim());
}

export function normalizeOrganizationId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return ORGANIZATION_ID_REGEX.test(trimmed) ? trimmed : null;
}

export function getDefaultOrganizationId(
  env?: Record<string, string | undefined>,
): string {
  const fromEnv =
    env?.KARAVALI_DEFAULT_ORGANIZATION_ID ??
    env?.VITE_DEFAULT_ORGANIZATION_ID ??
    (typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>).VITE_DEFAULT_ORGANIZATION_ID
      : undefined);
  return normalizeOrganizationId(fromEnv) ?? DEFAULT_ORGANIZATION_ID;
}

export interface OrganizationResolutionInput {
  userDocOrgId?: unknown;
  adminDocOrgId?: unknown;
  tokenClaimOrgId?: unknown;
  fallbackOrgId?: string;
}

export type OrganizationResolutionResult =
  | {
      ok: true;
      organizationId: string;
      source: 'explicit' | 'legacy_default';
    }
  | {
      ok: false;
      code: 'INVALID_ORGANIZATION_ID' | 'ORGANIZATION_MISMATCH';
      message: string;
    };

/**
 * Authoritatively resolves a user's organisation ID from `users/{uid}`,
 * `admins/{uid}`, and optional token custom claim. Rejects malformed IDs or
 * any disagreement between records (fail-closed).
 */
export function resolveAuthoritativeOrganizationId(
  input: OrganizationResolutionInput,
): OrganizationResolutionResult {
  const rawFields: Array<{ label: string; raw: unknown }> = [
    { label: 'users/{uid}.organizationId', raw: input.userDocOrgId },
    { label: 'admins/{uid}.organizationId', raw: input.adminDocOrgId },
    { label: 'token.organizationId', raw: input.tokenClaimOrgId },
  ];

  const resolvedValues: Array<{ label: string; value: string }> = [];
  for (const field of rawFields) {
    if (field.raw === undefined || field.raw === null || field.raw === '') continue;
    const normalized = normalizeOrganizationId(field.raw);
    if (!normalized) {
      return {
        ok: false,
        code: 'INVALID_ORGANIZATION_ID',
        message: `${field.label} is not a valid organisation identifier.`,
      };
    }
    resolvedValues.push({ label: field.label, value: normalized });
  }

  if (resolvedValues.length === 0) {
    const fallback = normalizeOrganizationId(input.fallbackOrgId) ?? DEFAULT_ORGANIZATION_ID;
    return {
      ok: true,
      organizationId: fallback,
      source: 'legacy_default',
    };
  }

  const primary = resolvedValues[0].value;
  for (const entry of resolvedValues.slice(1)) {
    if (entry.value !== primary) {
      return {
        ok: false,
        code: 'ORGANIZATION_MISMATCH',
        message: `Organisation mismatch between ${resolvedValues[0].label} (${primary}) and ${entry.label} (${entry.value}).`,
      };
    }
  }

  return {
    ok: true,
    organizationId: primary,
    source: 'explicit',
  };
}

/**
 * Checks whether a Firestore record belongs to `actorOrgId`.
 * - If the record explicitly carries `organizationId`, it MUST strictly match `actorOrgId`.
 * - If the record is an untagged legacy pre-5.9 document, it is only permitted when
 *   `allowLegacyUntaggedForDefaultOrg` is true AND `actorOrgId === DEFAULT_ORGANIZATION_ID`.
 */
export function recordBelongsToOrganization(
  recordOrgId: unknown,
  actorOrgId: string,
  allowLegacyUntaggedForDefaultOrg = true,
): boolean {
  const normalized = normalizeOrganizationId(recordOrgId);
  if (normalized) {
    return normalized === actorOrgId;
  }
  if (recordOrgId !== undefined && recordOrgId !== null && recordOrgId !== '') {
    // Malformed non-empty org ID never matches
    return false;
  }
  return allowLegacyUntaggedForDefaultOrg && actorOrgId === DEFAULT_ORGANIZATION_ID;
}

/**
 * Phase 5.9 instant shop activation visibility rule:
 * - Newly created shops use `status: 'active'`.
 * - Legacy `'approved'` and legacy `'pending_approval'` shops remain visible as
 *   active shops so no existing shop data is ever hidden after removing approvals.
 * - Only explicitly deactivated (`'inactive'`) or legacy `'rejected'` shops are hidden
 *   from active route planning unless explicitly filtered by an Admin.
 */
export function isShopActiveForDisplay(shop: Pick<Shop, 'status'> | { status?: ShopStatus }): boolean {
  const st = shop.status;
  if (!st || st === 'active' || st === 'approved' || st === 'pending_approval') {
    return true;
  }
  return false;
}

export function normalizeShopStatusForDisplay(status?: ShopStatus): 'active' | 'inactive' {
  return isShopActiveForDisplay({ status }) ? 'active' : 'inactive';
}
