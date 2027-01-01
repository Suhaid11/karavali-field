#!/usr/bin/env node
/**
 * Phase 5.9 — Read-Only Schema Inventory & Controlled Dry-Run Migration Tool
 *
 * Inspects Firestore collections for:
 *  - Documents missing `organizationId`
 *  - Distinct `organizationId` values present
 *  - Conflicting `createdByUid` / `ownerUid` / `salesmanUid` fields
 *  - Route references & shop status distribution (legacy `approved`, `pending_approval`, `rejected`, `active`, `inactive`)
 *  - Unclassifiable records
 *
 * SAFETY GUARDRAILS:
 *  - Default mode is STRICTLY READ-ONLY (`--dry-run`).
 *  - `--apply` is ONLY permitted against the isolated local Emulator project (`demo-karavali-feild`)
 *    with `FIRESTORE_EMULATOR_HOST` explicitly set.
 *  - Live projects (`karavali-feild`, `karavali-feild-route`) and forbidden project (`kinetic-surface-v4flp`)
 *    are HARD-BLOCKED from `--apply` writes.
 */

import { initializeApp, deleteApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const FORBIDDEN_PROJECTS = new Set(['kinetic-surface-v4flp']);
const LIVE_PROTECTED_PROJECTS = new Set(['karavali-feild', 'karavali-feild-route']);
const ALLOWED_EMULATOR_PROJECT = 'demo-karavali-feild';
const DEFAULT_ORG_ID = 'org_karavali_default';

export const DOMAIN_25_COLLECTIONS = [
  'admins',
  'users',
  'shops',
  'shopPhotos',
  'shopChangeLogs',
  'routes',
  'visits',
  'saleEntries',
  'saleChangeLogs',
  'businessSettings',
  'parties',
  'items',
  'warehouses',
  'salesDocuments',
  'purchaseDocuments',
  'payments',
  'expenses',
  'cashBankAccounts',
  'cashBankTransfers',
  'stockMovements',
  'stockBalances',
  'accounts',
  'journalEntries',
  'documentSequences',
  'businessAuditLogs',
];

export const SYSTEM_AND_EPHEMERAL_3_COLLECTIONS = [
  'activeVisits',
  'idempotencyKeys',
  'migrationManifests',
];

export const ALL_28_COLLECTIONS = [
  ...DOMAIN_25_COLLECTIONS,
  ...SYSTEM_AND_EPHEMERAL_3_COLLECTIONS,
];

const COLLECTIONS = ALL_28_COLLECTIONS;

function parseArgs(argv) {
  const args = new Set(argv.slice(2));
  let projectId =
    process.env.KARAVALI_EMULATOR_PROJECT_ID ||
    process.env.EMO_PROJECT_ID ||
    ALLOWED_EMULATOR_PROJECT;
  let orgId = DEFAULT_ORG_ID;

  for (const a of argv.slice(2)) {
    if (a.startsWith('--project=')) projectId = a.slice('--project='.length).trim();
    if (a.startsWith('--org=')) orgId = a.slice('--org='.length).trim();
  }

  return {
    apply: args.has('--apply'),
    normalizeLegacyPendingShops: args.has('--normalize-pending-shops'),
    projectId,
    orgId,
    json: args.has('--json'),
  };
}

export function assertSafeMigrationTarget({ projectId, apply, emulatorHost }) {
  if (!projectId) {
    throw new Error('PROJECT_ID_REQUIRED: No Firebase projectId specified.');
  }
  if (FORBIDDEN_PROJECTS.has(projectId)) {
    throw new Error(`FORBIDDEN_PROJECT_BLOCKED: Refusing any operation on "${projectId}".`);
  }
  if (apply) {
    if (LIVE_PROTECTED_PROJECTS.has(projectId) || projectId !== ALLOWED_EMULATOR_PROJECT) {
      throw new Error(
        `LIVE_MIGRATION_BLOCKED: --apply is strictly restricted to local Emulator project "${ALLOWED_EMULATOR_PROJECT}" (got "${projectId}"). Never mutate production without an explicit backup and controlled runbook.`,
      );
    }
    if (!emulatorHost) {
      throw new Error(
        'EMULATOR_HOST_REQUIRED: --apply requires FIRESTORE_EMULATOR_HOST to be set so live Firestore can never be contacted accidentally.',
      );
    }
  }
}

export function inspectCollectionDocs(collectionName, docs, targetOrgId = DEFAULT_ORG_ID) {
  const orgCounts = {};
  let missingOrgId = 0;
  let legacyPendingShops = 0;
  let legacyApprovedShops = 0;
  let activeShops = 0;
  let inactiveOrRejectedShops = 0;
  let shopsMissingRouteRef = 0;
  let conflictingCreatorFields = 0;
  let unclassifiableRecords = 0;

  for (const { id, data } of docs) {
    if (!data || typeof data !== 'object') {
      unclassifiableRecords++;
      continue;
    }

    const rawOrg = typeof data.organizationId === 'string' ? data.organizationId.trim() : '';
    if (!rawOrg) {
      missingOrgId++;
    } else {
      orgCounts[rawOrg] = (orgCounts[rawOrg] || 0) + 1;
    }

    if (data.ownerUid && data.createdByUid && data.ownerUid !== data.createdByUid) {
      conflictingCreatorFields++;
    }

    if (collectionName === 'shops') {
      const st = data.status;
      if (st === 'active') activeShops++;
      else if (st === 'approved') legacyApprovedShops++;
      else if (st === 'pending_approval') legacyPendingShops++;
      else if (st === 'inactive' || st === 'rejected') inactiveOrRejectedShops++;
      else unclassifiableRecords++;

      if (!data.routeId && (!Array.isArray(data.assignedSalesmanUids) || data.assignedSalesmanUids.length === 0)) {
        shopsMissingRouteRef++;
      }
    }

    if (!id) unclassifiableRecords++;
  }

  return {
    collection: collectionName,
    totalDocs: docs.length,
    missingOrgId,
    distinctOrgIds: orgCounts,
    wouldBackfillOrgId: missingOrgId,
    targetOrgId,
    conflictingCreatorFields,
    unclassifiableRecords,
    ...(collectionName === 'shops'
      ? {
          shopStatuses: {
            active: activeShops,
            legacyApproved: legacyApprovedShops,
            legacyPendingApproval: legacyPendingShops,
            inactiveOrRejected: inactiveOrRejectedShops,
          },
          shopsMissingRouteRef,
        }
      : {}),
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '';

  assertSafeMigrationTarget({
    projectId: opts.projectId,
    apply: opts.apply,
    emulatorHost,
  });

  if (!emulatorHost) {
    console.error(
      'NOTE: FIRESTORE_EMULATOR_HOST is not set. To run against the local emulator, start Firestore Emulator and set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080.',
    );
  }

  const appName = `karavali-phase59-migrate-${Date.now()}`;
  const app = initializeApp({ projectId: opts.projectId }, appName);
  const db = getFirestore(app);

  const report = {
    mode: opts.apply ? 'apply_emulator_only' : 'dry_run_read_only',
    projectId: opts.projectId,
    emulatorHost: emulatorHost || null,
    targetOrganizationId: opts.orgId,
    generatedAt: new Date().toISOString(),
    collections: [],
    totals: {
      totalDocs: 0,
      missingOrgId: 0,
      legacyPendingShops: 0,
      appliedOrgUpdates: 0,
      appliedShopStatusUpdates: 0,
    },
  };

  try {
    for (const colName of COLLECTIONS) {
      const snap = await db.collection(colName).get();
      const docs = snap.docs.map((d) => ({ id: d.id, data: d.data(), ref: d.ref }));
      const summary = inspectCollectionDocs(colName, docs, opts.orgId);
      report.collections.push(summary);
      report.totals.totalDocs += summary.totalDocs;
      report.totals.missingOrgId += summary.missingOrgId;
      if (summary.shopStatuses) {
        report.totals.legacyPendingShops += summary.shopStatuses.legacyPendingApproval;
      }

      if (opts.apply) {
        let batch = db.batch();
        let batchOps = 0;

        for (const item of docs) {
          const patch = {};
          if (!item.data.organizationId || typeof item.data.organizationId !== 'string') {
            patch.organizationId = opts.orgId;
            report.totals.appliedOrgUpdates++;
          }
          if (
            colName === 'shops' &&
            opts.normalizeLegacyPendingShops &&
            (item.data.status === 'pending_approval' || item.data.status === 'approved')
          ) {
            patch.status = 'active';
            report.totals.appliedShopStatusUpdates++;
          }
          if (Object.keys(patch).length > 0) {
            patch.updatedAt = FieldValue.serverTimestamp();
            batch.update(item.ref, patch);
            batchOps++;
            if (batchOps >= 400) {
              await batch.commit();
              batch = db.batch();
              batchOps = 0;
            }
          }
        }
        if (batchOps > 0) {
          await batch.commit();
        }
      }
    }

    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`\n=== Karavali Field Phase 5.9 Inventory Report (${report.mode}) ===`);
      console.log(`Project: ${report.projectId} | Target Org: ${report.targetOrganizationId}`);
      console.log(`Total Docs: ${report.totals.totalDocs} | Missing organizationId: ${report.totals.missingOrgId} | Legacy Pending Shops: ${report.totals.legacyPendingShops}`);
      for (const c of report.collections) {
        if (c.totalDocs === 0) continue;
        console.log(
          `  - ${c.collection}: ${c.totalDocs} docs (missingOrgId=${c.missingOrgId}, orgs=${JSON.stringify(c.distinctOrgIds)})`,
        );
        if (c.shopStatuses) {
          console.log(`      shopStatuses=${JSON.stringify(c.shopStatuses)}, missingRouteRef=${c.shopsMissingRouteRef}`);
        }
      }
      if (opts.apply) {
        console.log(
          `Applied updates (idempotent): orgId=${report.totals.appliedOrgUpdates}, shopStatus=${report.totals.appliedShopStatusUpdates}`,
        );
      } else {
        console.log('Dry-run complete. Zero documents were modified.');
      }
    }
  } finally {
    if (getApps().some((a) => a.name === appName)) {
      await deleteApp(app);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('[migrate-org-and-shops] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
