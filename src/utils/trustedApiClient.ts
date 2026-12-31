/**
 * Phase 5.6 — Browser-Safe Client for Karavali Trusted Posting & Scoped Salesman Read APIs.
 *
 * STRICTLY FRONTEND-SAFE:
 * - Browser-only fetch client; zero server/admin SDK imports.
 * - Attaches the signed-in Firebase Web Auth ID token (`Authorization: Bearer <idToken>`).
 * - Never sends client-trusted role/UID overrides as authority; server always derives identity from token.
 */

import { auth as firebaseAuth } from '../firebase';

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
  return user.getIdToken(forceRefresh);
}

async function authedJsonFetch<T>(
  url: string,
  init: { method?: 'GET' | 'POST'; body?: unknown } = {},
): Promise<T> {
  const token = await getCurrentFirebaseIdToken(false);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(url, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });

  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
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
