/**
 * Phase 5.5 — Trusted Server-Side Posting Validator.
 *
 * Authoritatively validates and recalculates distributor billing, GST, discounts,
 * salesman discount caps, and stock sufficiency on the server (`server.ts`).
 *
 * IMPORTANT: Production Cloud Firestore commits remain FAIL-CLOSED (HTTP 503)
 * until Firebase Admin SDK + authenticated Firebase Auth ID token verification
 * + Emulator integration tests are explicitly provisioned and verified.
 */

import type { GstClassification, PriceTaxMode } from '../businessTypes.ts';
import { calculateDocumentTotals, determineTaxDirection } from './billing.ts';
import { validateSalesmanDiscountLimit } from './distributorOps.ts';

export interface TrustedInvoiceLineInput {
  itemId: string;
  name: string;
  sku?: string;
  hsnSac?: string;
  unit: string;
  qty: number;
  unitPricePaise: number;
  discountPct: number;
  gstClassification: GstClassification;
  gstRatePct: number;
  availableStockQty?: number;
  trackStock?: boolean;
}

export interface TrustedInvoiceValidationRequest {
  actorRole: 'admin' | 'salesman';
  sellerStateCode: string;
  buyerStateCode: string;
  gstRegistered: boolean;
  priceMode?: PriceTaxMode;
  maxSalesmanDiscountPct: number;
  invoiceDiscountPct: number;
  claimedGrandTotalPaise?: number;
  cashPaise?: number;
  upiPaise?: number;
  lines: TrustedInvoiceLineInput[];
}

export interface TrustedValidationResult {
  ok: boolean;
  errors: string[];
  tamperDetected: boolean;
  recalculated?: ReturnType<typeof calculateDocumentTotals>;
}

export function validateTrustedSalesInvoicePayload(
  payload: TrustedInvoiceValidationRequest,
): TrustedValidationResult {
  const errors: string[] = [];
  let tamperDetected = false;

  if (!payload || !Array.isArray(payload.lines) || payload.lines.length === 0) {
    return { ok: false, errors: ['At least one invoice line is required.'], tamperDetected: false };
  }
  if (payload.lines.length > 100) {
    return { ok: false, errors: ['Maximum 100 lines allowed per invoice.'], tamperDetected: false };
  }

  for (let idx = 0; idx < payload.lines.length; idx++) {
    const ln = payload.lines[idx];
    if (!ln.itemId || !ln.name) {
      errors.push(`Line ${idx + 1}: itemId and name are required.`);
    }
    if (!Number.isFinite(ln.qty) || ln.qty <= 0) {
      errors.push(`Line ${idx + 1} (${ln.name || 'item'}): qty must be positive.`);
    }
    if (!Number.isInteger(ln.unitPricePaise) || ln.unitPricePaise < 0) {
      errors.push(`Line ${idx + 1} (${ln.name || 'item'}): unitPricePaise must be a non-negative integer.`);
    }
    if (!Number.isFinite(ln.discountPct) || ln.discountPct < 0 || ln.discountPct > 100) {
      errors.push(`Line ${idx + 1} (${ln.name || 'item'}): discountPct must be 0..100.`);
    }
    if (
      ln.trackStock &&
      typeof ln.availableStockQty === 'number' &&
      Number.isFinite(ln.availableStockQty) &&
      ln.qty > ln.availableStockQty
    ) {
      errors.push(
        `Line ${idx + 1} (${ln.name}): insufficient stock (available ${ln.availableStockQty}, requested ${ln.qty}).`,
      );
    }
  }

  const discCheck = validateSalesmanDiscountLimit({
    role: payload.actorRole,
    maxSalesmanDiscountPct: payload.maxSalesmanDiscountPct,
    invoiceDiscountPct: payload.invoiceDiscountPct,
    lines: payload.lines.map((l) => ({
      name: l.name,
      qty: l.qty,
      unitPricePaise: l.unitPricePaise,
      discountPct: l.discountPct,
    })),
  });
  if (!discCheck.valid && discCheck.reason) {
    errors.push(discCheck.reason);
    tamperDetected = true;
  }

  if (errors.length > 0) {
    return { ok: false, errors, tamperDetected };
  }

  const netAfterLineDisc = payload.lines.reduce((acc, ln) => {
    const gross = Math.round(ln.qty * ln.unitPricePaise);
    const lineDisc = Math.round((gross * ln.discountPct) / 100);
    return acc + Math.max(0, gross - lineDisc);
  }, 0);
  const invoiceDiscountPaise = Math.round(
    (netAfterLineDisc * Math.max(0, Math.min(100, payload.invoiceDiscountPct || 0))) / 100,
  );
  const taxDirection = determineTaxDirection(
    payload.sellerStateCode,
    payload.buyerStateCode,
    payload.gstRegistered,
  );

  const recalculated = calculateDocumentTotals(
    payload.lines.map((ln, i) => ({
      lineId: `srv_ln_${i + 1}`,
      itemId: ln.itemId,
      name: ln.name,
      sku: ln.sku || '',
      hsnSac: ln.hsnSac || '',
      unit: ln.unit || 'PCS',
      qty: ln.qty,
      unitPricePaise: ln.unitPricePaise,
      discountPct: ln.discountPct,
      gstClassification: ln.gstClassification,
      gstRatePct: ln.gstRatePct,
      trackStock: ln.trackStock,
    })),
    {
      taxDirection,
      priceMode: payload.priceMode || 'exclusive',
      invoiceDiscountPaise,
      roundOffEnabled: true,
    },
  );

  if (
    typeof payload.claimedGrandTotalPaise === 'number' &&
    payload.claimedGrandTotalPaise !== recalculated.grandTotalPaise
  ) {
    tamperDetected = true;
    errors.push(
      `Client total mismatch: claimed ${payload.claimedGrandTotalPaise} paise, authoritative server total is ${recalculated.grandTotalPaise} paise.`,
    );
  }

  const cash = payload.cashPaise ?? 0;
  const upi = payload.upiPaise ?? 0;
  if (!Number.isInteger(cash) || cash < 0 || !Number.isInteger(upi) || upi < 0) {
    errors.push('Payment amounts must be non-negative integer paise.');
  } else if (cash + upi > recalculated.grandTotalPaise) {
    errors.push('Cash + UPI received exceeds authoritative invoice Grand Total.');
  }

  return {
    ok: errors.length === 0,
    errors,
    tamperDetected,
    recalculated,
  };
}
