/**
 * Phase 5.6 — Browser-Safe Client for Karavali Trusted Posting & Scoped Salesman Read APIs.
 *
 * STRICTLY FRONTEND-SAFE:
 * - Browser-only fetch client; zero server/admin SDK imports.
 * - Attaches the signed-in Firebase Web Auth ID token (`Authorization: Bearer <idToken>`).
 * - Never sends client-trusted role/UID overrides as authority; server always derives identity from token.
 */

import { auth as firebaseAuth } from '../firebase';
import { recordAuthLifecycleEvent } from './authDiagnostics';
import { createSingleFlightTokenRefresher } from './authFlow';

const apiForceTokenRefresher = createSingleFlightTokenRefresher<string>({ minCooldownMs: 0 });

export interface TrustedApiErrorResponse {
  ok: false;
  code: string;
  message: string;
  reasonCode?: string;
  details?: unknown;
}

export interface TrustedCommitClientResult {
  ok: true;
  operation: string;
  idempotentReplay: boolean;
  docId: string;
  docNumber: string;
  journalId?: string;
  paymentIds?: string[];
  paymentNumbers?: string[];
  authoritativeGrandTotalPaise?: number;
}

export class TrustedClientRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'TrustedClientRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function getCurrentFirebaseIdToken(forceRefresh = false): Promise<string> {
  const user = firebaseAuth?.currentUser;
  if (!user) {
    throw new TrustedClientRequestError(
      401,
      'AUTH_TOKEN_MISSING',
      'Sign in with Firebase Authentication to use server-verified Business APIs.',
    );
  }
  if (!forceRefresh) {
    return user.getIdToken(false);
  }
  const outcome = await apiForceTokenRefresher.run({
    uid: user.uid,
    getActiveUid: () => firebaseAuth?.currentUser?.uid ?? null,
    refreshFn: () => user.getIdToken(true),
  });
  if (outcome.status === 'stale_uid_cancelled' || !outcome.value) {
    throw new TrustedClientRequestError(
      401,
      'AUTH_ACCOUNT_CHANGED',
      'Signed-in account changed during token refresh. Retry with the active account.',
    );
  }
  return outcome.value;
}

/**
 * Pure, unit-testable authenticated JSON fetch helper.
 *
 * Security & Session Resilience Invariants:
 * - NEVER calls `signOut(auth)` on API 401/403/500/503 or network failures.
 * - If the backend reports `401 AUTH_TOKEN_EXPIRED`, automatically force-refreshes
 *   the Firebase ID token ONCE (`getToken(true)`) and retries the request cleanly.
 * - Does NOT retry on `AUTH_TOKEN_REVOKED`, `AUTH_USER_DISABLED`, `403`, or `503`.
 * - Records safe status codes and endpoint paths (never tokens or request bodies).
 */
export async function executeAuthedJsonFetch<T>(params: {
  url: string;
  method?: 'GET' | 'POST';
  body?: unknown;
  getToken: (forceRefresh: boolean) => Promise<string>;
  fetchFn?: typeof fetch;
  uid?: string | null;
  getActiveUid?: () => string | null;
}): Promise<T> {
  const fetchImpl = params.fetchFn ?? fetch;
  const method = params.method ?? 'GET';
  const safePath = params.url.split('?')[0];
  const initialUid = params.uid ?? null;

  const sendOnce = async (token: string) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (params.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const resp = await fetchImpl(params.url, {
      method,
      headers,
      body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    return { resp, data };
  };

  const firstToken = await params.getToken(false);
  let { resp, data } = await sendOnce(firstToken);

  if (resp.status === 401 && String(data.code || '') === 'AUTH_TOKEN_EXPIRED') {
    if (initialUid && params.getActiveUid && params.getActiveUid() !== initialUid) {
      throw new TrustedClientRequestError(
        401,
        'AUTH_ACCOUNT_CHANGED',
        'Signed-in account changed before token refresh retry. Request cancelled safely.',
      );
    }
    recordAuthLifecycleEvent({
      event: 'token_refresh_started',
      uid: initialUid,
      hasCurrentUser: Boolean(initialUid),
      detail: { trigger: 'api_401_expired', path: safePath },
    });
    try {
      const refreshedToken = await params.getToken(true);
      if (initialUid && params.getActiveUid && params.getActiveUid() !== initialUid) {
        throw new TrustedClientRequestError(
          401,
          'AUTH_ACCOUNT_CHANGED',
          'Signed-in account changed during token refresh. Stale retry aborted.',
        );
      }
      recordAuthLifecycleEvent({
        event: 'token_refresh_ok',
        uid: initialUid,
        hasCurrentUser: Boolean(initialUid),
        detail: { trigger: 'api_401_expired', path: safePath },
      });
      ({ resp, data } = await sendOnce(refreshedToken));
    } catch (refreshErr) {
      if (refreshErr instanceof TrustedClientRequestError && refreshErr.code === 'AUTH_ACCOUNT_CHANGED') {
        throw refreshErr;
      }
      recordAuthLifecycleEvent({
        event: 'token_refresh_failed',
        uid: initialUid,
        hasCurrentUser: Boolean(initialUid),
        detail: {
          trigger: 'api_401_expired',
          path: safePath,
          reason: refreshErr instanceof Error ? refreshErr.message : 'refresh_failed',
        },
      });
      throw new TrustedClientRequestError(
        401,
        'AUTH_TOKEN_REFRESH_FAILED',
        'Your Firebase session token could not be refreshed right now. Check connectivity and retry.',
      );
    }
  }

  recordAuthLifecycleEvent({
    event: 'api_auth_status',
    uid: params.uid ?? null,
    hasCurrentUser: Boolean(params.uid),
    detail: {
      path: safePath,
      method,
      status: resp.status,
      code: resp.ok && data.ok !== false ? 'OK' : String(data.code || 'API_ERROR'),
    },
  });

  if (!resp.ok || data.ok === false) {
    throw new TrustedClientRequestError(
      resp.status,
      String(data.code || 'API_ERROR'),
      String(data.message || `Trusted API request failed (${resp.status}).`),
      data.details,
    );
  }
  return data as T;
}

async function authedJsonFetch<T>(
  url: string,
  init: { method?: 'GET' | 'POST'; body?: unknown } = {},
): Promise<T> {
  return executeAuthedJsonFetch<T>({
    url,
    method: init.method,
    body: init.body,
    getToken: (forceRefresh) => getCurrentFirebaseIdToken(forceRefresh),
    uid: firebaseAuth?.currentUser?.uid ?? null,
    getActiveUid: () => firebaseAuth?.currentUser?.uid ?? null,
  });
}

export async function commitTrustedBusinessOperation(params: {
  operation:
    | 'opening_stock'
    | 'sales_invoice'
    | 'purchase_bill'
    | 'credit_note'
    | 'debit_note'
    | 'payment'
    | 'expense'
    | 'cash_transfer'
    | 'stock_adjustment'
    | 'stock_allocation'
    | 'unsold_stock_return'
    | 'journal_reversal';
  idempotencyKey: string;
  payload: Record<string, unknown>;
}): Promise<TrustedCommitClientResult> {
  return authedJsonFetch<TrustedCommitClientResult>('/api/business/trusted-post/commit', {
    method: 'POST',
    body: params,
  });
}

export async function fetchSalesmanCatalogApi(): Promise<{
  ok: true;
  salesmanUid: string;
  warehouse: { id: string; name: string; code: string } | null;
  policy: {
    maxSalesmanDiscountPct: number;
    gstRegistered: boolean;
    sellerStateCode: string;
    roundOffEnabled: boolean;
  };
  items: Array<{
    id: string;
    kind: 'product' | 'service';
    name: string;
    sku: string;
    barcode: string;
    unit: string;
    hsnSac: string;
    category: string;
    gstClassification: 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
    gstRatePct: number;
    sellingPricePaise: number;
    defaultDiscountPct: number;
    priceTaxMode: 'exclusive' | 'inclusive';
    trackStock: boolean;
    minStock: number;
    availableQtyInMyWarehouse: number;
  }>;
  accounts: Array<{
    id: string;
    name: string;
    kind: 'cash' | 'bank' | 'upi';
    accountNumberMasked: string;
  }>;
}> {
  return authedJsonFetch('/api/business/salesman/catalog');
}

export async function fetchSalesmanMyStockApi(date?: string) {
  const qs = date ? `?date=${encodeURIComponent(date)}` : '';
  return authedJsonFetch(`/api/business/salesman/my-stock${qs}`);
}

export async function fetchSalesmanMySalesApi(params?: {
  fromDate?: string;
  toDate?: string;
  limit?: number;
  cursor?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.fromDate) sp.set('fromDate', params.fromDate);
  if (params?.toDate) sp.set('toDate', params.toDate);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.cursor) sp.set('cursor', params.cursor);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return authedJsonFetch(`/api/business/salesman/my-sales${qs}`);
}

export async function fetchSalesmanShopHistoryApi(shopId?: string) {
  const qs = shopId ? `?shopId=${encodeURIComponent(shopId)}` : '';
  return authedJsonFetch(`/api/business/salesman/shop-history${qs}`);
}

export async function fetchSalesmanDailySummaryApi(params?: {
  date?: string;
  fromDate?: string;
  toDate?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.date) sp.set('date', params.date);
  if (params?.fromDate) sp.set('fromDate', params.fromDate);
  if (params?.toDate) sp.set('toDate', params.toDate);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return authedJsonFetch(`/api/business/salesman/daily-summary${qs}`);
}

export interface ServerAuthStatusResponse {
  ok: true;
  uid: string;
  role: 'admin' | 'salesman';
  active: boolean;
  organizationId: string;
  claimRolePresent: boolean;
  claimRole: string | null;
}

export async function fetchServerAuthStatusApi(): Promise<ServerAuthStatusResponse> {
  return authedJsonFetch<ServerAuthStatusResponse>('/api/admin/auth-status');
}

export interface ProvisionUserClientResult {
  ok: true;
  targetUid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'salesman';
  active: boolean;
  accountStatus: 'pending_approval' | 'active' | 'suspended' | 'rejected';
  organizationId: string;
  adminRecordActive: boolean;
  refreshTokensRevoked: boolean;
  customClaimsSet: {
    role: 'admin' | 'salesman';
    organizationId: string;
  };
  tokenRefreshRequired: true;
  grantedByUid: string;
  provisionedAtMs: number;
}

export async function provisionOrganizationUserApi(params: {
  targetUid?: string;
  targetEmail?: string;
  role: 'admin' | 'salesman';
  active?: boolean;
  accountStatus?: 'pending_approval' | 'active' | 'suspended' | 'rejected';
  rejectionReason?: string;
  assignedWarehouseId?: string;
  displayName?: string;
  phone?: string;
}): Promise<ProvisionUserClientResult> {
  return authedJsonFetch<ProvisionUserClientResult>('/api/admin/users/provision', {
    method: 'POST',
    body: params,
  });
}

export interface ServerCapabilitiesResponse {
  ok: true;
  trustedPostingCommitEnabled: boolean;
  trustedPostingMode: string;
  trustedPostingProjectId: string | null;
  trustedPostingStatus: string;
  adminProvisioningEnabled: boolean;
  adminProvisioningMode: string;
  userBootstrapEnabled: boolean;
  userBootstrapMode: string;
}

/**
 * Reads non-sensitive runtime capability flags from `GET /api/health` so Team Management
 * and Salesman Cloud Sync honestly reflect actual backend readiness.
 */
export async function fetchServerCapabilitiesApi(): Promise<ServerCapabilitiesResponse | null> {
  try {
    const resp = await fetch('/api/health', { method: 'GET', cache: 'no-store' });
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || data.ok !== true) return null;
    return {
      ok: true,
      trustedPostingCommitEnabled: data.trustedPostingCommitEnabled === true,
      trustedPostingMode: String(data.trustedPostingMode || 'disabled'),
      trustedPostingProjectId:
        typeof data.trustedPostingProjectId === 'string' && data.trustedPostingProjectId.trim()
          ? data.trustedPostingProjectId.trim()
          : null,
      trustedPostingStatus: String(data.trustedPostingStatus || 'unknown'),
      adminProvisioningEnabled: data.adminProvisioningEnabled === true,
      adminProvisioningMode: String(data.adminProvisioningMode || 'disabled'),
      userBootstrapEnabled: data.userBootstrapEnabled === true,
      userBootstrapMode: String(data.userBootstrapMode || 'disabled'),
    };
  } catch {
    return null;
  }
}

export interface BootstrapUserClientResult {
  ok: true;
  created: boolean;
  state:
    | 'authorized_admin'
    | 'authorized_salesman'
    | 'pending_approval'
    | 'suspended'
    | 'rejected'
    | 'access_denied';
  routingDestination:
    | 'authorized_admin'
    | 'authorized_salesman'
    | 'pending_approval'
    | 'suspended'
    | 'rejected'
    | 'access_denied';
  reason?: string;
  profile: {
    uid: string;
    email: string;
    displayName: string;
    phone: string;
    role: 'admin' | 'salesman' | 'pending';
    active: boolean;
    accountStatus: 'pending_approval' | 'active' | 'suspended' | 'rejected';
    organizationId: string;
    authProvider: string;
    photoUrl?: string;
    rejectionReason?: string;
    createdAtIso: string;
    lastLoginAtIso: string;
  };
}

/**
 * Calls the idempotent server-side user profile bootstrap endpoint (`POST /api/auth/bootstrap`).
 * Identity is derived strictly from the Firebase ID token; never sends client role or org overrides.
 */
export async function bootstrapAuthenticatedUserApi(): Promise<BootstrapUserClientResult> {
  return authedJsonFetch<BootstrapUserClientResult>('/api/auth/bootstrap', {
    method: 'POST',
    body: {},
  });
}

/**
 * Forces a Firebase ID token refresh so newly granted custom role claims
 * (`{ role: 'admin', organizationId }`) take effect immediately without signing out.
 */
export async function forceRefreshFirebaseIdToken(): Promise<{
  refreshed: boolean;
  claimRole: string | null;
  claimOrgId: string | null;
}> {
  const user = firebaseAuth?.currentUser;
  if (!user) {
    return { refreshed: false, claimRole: null, claimOrgId: null };
  }
  recordAuthLifecycleEvent({
    event: 'token_refresh_started',
    uid: user.uid,
    hasCurrentUser: true,
    detail: { trigger: 'manual_or_lifecycle_refresh' },
  });
  try {
    await user.getIdToken(true);
    const tokenResult = await user.getIdTokenResult();
    const claimRole =
      typeof tokenResult.claims.role === 'string' ? tokenResult.claims.role.trim().toLowerCase() : null;
    const claimOrgId =
      typeof tokenResult.claims.organizationId === 'string'
        ? tokenResult.claims.organizationId.trim()
        : null;
    recordAuthLifecycleEvent({
      event: 'token_refresh_ok',
      uid: user.uid,
      hasCurrentUser: true,
      detail: {
        claimRole: claimRole || 'none',
        claimOrgId: claimOrgId || 'none',
      },
    });
    return { refreshed: true, claimRole, claimOrgId };
  } catch (err) {
    recordAuthLifecycleEvent({
      event: 'token_refresh_failed',
      uid: user.uid,
      hasCurrentUser: true,
      detail: {
        reason: err instanceof Error ? err.message : 'refresh_failed',
      },
    });
    throw err;
  }
}

