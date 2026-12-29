/**
 * Document lifecycle state machine for Karavali Field Business Suite (Phase 5.1).
 *
 * Enforces explicit allowed status transitions and prevents silent edits or
 * deletion of posted, converted, cancelled, or reversed financial records.
 */

export type BusinessLifecycleStatus =
  | 'draft'
  | 'pending_approval'
  | 'posted'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'converted'
  | 'cancelled'
  | 'reversed';

export const ALLOWED_DOC_TRANSITIONS: Record<BusinessLifecycleStatus, readonly BusinessLifecycleStatus[]> = {
  draft: ['draft', 'pending_approval', 'posted', 'converted', 'cancelled'],
  pending_approval: ['draft', 'posted', 'cancelled'],
  posted: ['partially_paid', 'paid', 'overdue', 'reversed'],
  partially_paid: ['partially_paid', 'paid', 'overdue', 'reversed'],
  overdue: ['partially_paid', 'paid', 'reversed'],
  paid: ['reversed'],
  converted: [],
  cancelled: [],
  reversed: [],
};

export const POSTED_OR_FINAL_STATUSES: ReadonlySet<BusinessLifecycleStatus> = new Set([
  'posted',
  'partially_paid',
  'paid',
  'overdue',
  'converted',
  'cancelled',
  'reversed',
]);

export function canTransitionStatus(
  from: BusinessLifecycleStatus,
  to: BusinessLifecycleStatus,
): boolean {
  const allowed = ALLOWED_DOC_TRANSITIONS[from];
  return Boolean(allowed && allowed.includes(to));
}

export function assertValidStatusTransition(
  from: BusinessLifecycleStatus,
  to: BusinessLifecycleStatus,
  entityLabel = 'document',
): void {
  if (!canTransitionStatus(from, to)) {
    throw new Error(`Invalid status transition for ${entityLabel}: ${from} -> ${to}`);
  }
}

export function canEditDocumentBody(status: BusinessLifecycleStatus): boolean {
  return status === 'draft' || status === 'pending_approval';
}

export function canDeleteDocument(status: BusinessLifecycleStatus): boolean {
  return status === 'draft';
}

export function computePaymentLifecycleStatus(
  grandTotalPaise: number,
  paidPaise: number,
  dueDate: string,
  todayIst: string,
): 'posted' | 'partially_paid' | 'paid' | 'overdue' {
  const total = Math.max(0, Math.round(grandTotalPaise));
  const paid = Math.max(0, Math.round(paidPaise));
  if (total > 0 && paid >= total) return 'paid';
  if (paid > 0 && paid < total) return 'partially_paid';
  if (dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) && /^\d{4}-\d{2}-\d{2}$/.test(todayIst) && dueDate < todayIst) {
    return 'overdue';
  }
  return 'posted';
}

export const PAYMENT_PROJECTION_ALLOWED_FIELDS: ReadonlySet<string> = new Set([
  'paidPaise',
  'balancePaise',
  'status',
  'updatedAt',
  'updatedAtMs',
  'updatedByUid',
]);

export function assertPaymentProjectionOnlyPatch(patchKeys: string[]): void {
  for (const key of patchKeys) {
    if (!PAYMENT_PROJECTION_ALLOWED_FIELDS.has(key)) {
      throw new Error(
        `Posted document cannot modify "${key}". Only payment balance projection fields are allowed.`,
      );
    }
  }
}
