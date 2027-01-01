#!/usr/bin/env node
/**
 * Phase 5.10 (Part 4 & Part 5.1) — Strictly Read-Only Live Firebase Project Inventory
 *
 * Inspects `karavali-feild` and/or `karavali-feild-route` using Application Default
 * Credentials (ADC) with bounded, paginated queries across all 28 Firestore collections.
 *
 * NON-NEGOTIABLE SAFETY RULES:
 *  - STRICTLY READ-ONLY: zero writes, updates, deletes, or Auth mutations.
 *  - HARD-BLOCKS forbidden project `kinetic-surface-v4flp`.
 *  - ZERO PII / SECRETS: never prints emails, phone numbers, addresses, API keys, or tokens.
 *  - If no authorized ADC identity is present (and FIRESTORE_EMULATOR_HOST is not set),
 *    exits cleanly with code 2 and prints the exact authentication command required.
 *
 * Usage:
 *   node scripts/inventory-live-projects.mjs --compare
 *   node scripts/inventory-live-projects.mjs --project=karavali-feild-route --json
 *   node scripts/inventory-live-projects.mjs --project=karavali-feild --max-docs=2500
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initializeApp, deleteApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getFirestore, FieldPath } from 'firebase-admin/firestore';

export const FORBIDDEN_PROJECTS = new Set(['kinetic-surface-v4flp']);
export const KNOWN_LIVE_PROJECTS = ['karavali-feild', 'karavali-feild-route'];
export const DEFAULT_ORG_ID = 'org_karavali_default';

export const FIELD_OPS_10_COLLECTIONS = [
  'admins',
  'users',
  'shops',
  'shopPhotos',
  'shopChangeLogs',
  'routes',
  'visits',
  'activeVisits',
  'saleEntries',
  'saleChangeLogs',
];

export const BUSINESS_SUITE_18_COLLECTIONS = [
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
  'idempotencyKeys',
  'businessAuditLogs',
  'migrationManifests',
];

export const SYSTEM_OR_EPHEMERAL_COLLECTIONS = new Set([
  'activeVisits',
  'idempotencyKeys',
  'migrationManifests',
]);

export const ALL_28_COLLECTIONS = [
  ...FIELD_OPS_10_COLLECTIONS,
  ...BUSINESS_SUITE_18_COLLECTIONS,
];

const KNOWN_SHOP_STATUSES = new Set([
  'active',
  'approved',
  'pending_approval',
  'inactive',
  'rejected',
]);

const VALID_ORG_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export function assertSafeInventoryProject(projectId) {
  if (!projectId || typeof projectId !== 'string') {
    throw new Error('PROJECT_ID_REQUIRED: Specify --project=<id> or --compare.');
  }
  const clean = projectId.trim();
  if (FORBIDDEN_PROJECTS.has(clean)) {
    throw new Error(`FORBIDDEN_PROJECT_BLOCKED: Project "${clean}" is permanently forbidden.`);
  }
  return clean;
}

/**
 * 5-category legacy document classifier (Phase 5.10 Part 5.1):
 *   1. system_or_ephemeral
 *   2. already_tagged_default_org
 *   3. tagged_other_org
 *   4. legacy_untagged_attributable
 *   5. ownership_uncertain
 */
export function classifyLegacyDocument(collectionName, docId, data, targetOrgId = DEFAULT_ORG_ID) {
  if (SYSTEM_OR_EPHEMERAL_COLLECTIONS.has(collectionName)) {
    const rawOrg = typeof data?.organizationId === 'string' ? data.organizationId.trim() : '';
    if (rawOrg && rawOrg !== targetOrgId) {
      return { category: 'tagged_other_org', reason: 'system_doc_other_org', orgId: rawOrg };
    }
    return {
      category: 'system_or_ephemeral',
      reason: rawOrg ? 'system_doc_tagged' : 'system_doc_untagged',
      orgId: rawOrg || null,
    };
  }

  if (!docId || !data || typeof data !== 'object' || Array.isArray(data)) {
    return { category: 'ownership_uncertain', reason: 'malformed_document', orgId: null };
  }

  const rawOrg = typeof data.organizationId === 'string' ? data.organizationId.trim() : '';
  if (rawOrg) {
    if (!VALID_ORG_ID_RE.test(rawOrg)) {
      return { category: 'ownership_uncertain', reason: 'invalid_organizationId_format', orgId: rawOrg };
    }
    if (rawOrg === targetOrgId) {
      return { category: 'already_tagged_default_org', reason: 'matches_target_org', orgId: rawOrg };
    }
    return { category: 'tagged_other_org', reason: 'belongs_to_other_org', orgId: rawOrg };
  }

  // Missing organizationId — check for ambiguity/conflicts before attributing to default org
  if (data.ownerUid && data.createdByUid && data.ownerUid !== data.createdByUid) {
    return { category: 'ownership_uncertain', reason: 'conflicting_owner_and_creator_uid', orgId: null };
  }

  if (collectionName === 'shops') {
    const status = typeof data.status === 'string' ? data.status : '';
    if (!KNOWN_SHOP_STATUSES.has(status)) {
      return { category: 'ownership_uncertain', reason: 'unknown_shop_status', orgId: null };
    }
  }

  if (collectionName === 'users') {
    if (typeof data.uid !== 'string' || data.uid !== docId) {
      return { category: 'ownership_uncertain', reason: 'user_uid_mismatch', orgId: null };
    }
  }

  if (collectionName === 'admins') {
    if (typeof data.uid !== 'string' || data.uid !== docId) {
      return { category: 'ownership_uncertain', reason: 'admin_uid_mismatch', orgId: null };
    }
  }

  return {
    category: 'legacy_untagged_attributable',
    reason: 'missing_org_id_clean_legacy_record',
    orgId: null,
  };
}

export function summarizeCollectionInventory(
  collectionName,
  docs,
  { truncated = false, targetOrgId = DEFAULT_ORG_ID } = {},
) {
  const categories = {
    already_tagged_default_org: 0,
    tagged_other_org: 0,
    legacy_untagged_attributable: 0,
    ownership_uncertain: 0,
    system_or_ephemeral: 0,
  };
  const distinctOrgIds = {};
  const shopStatuses = {
    active: 0,
    approved: 0,
    pending_approval: 0,
    inactive: 0,
    rejected: 0,
    unknown: 0,
  };
  let shopsWithRouteId = 0;
  let shopsWithAssignedSalesmen = 0;
  let shopsMissingRouteAndSalesmen = 0;
  let activeUsersCount = 0;
  let activeAdminsCount = 0;
  let inactiveAdminsCount = 0;
  let multiSalesmanRoutesCount = 0;

  for (const { id, data } of docs) {
    const result = classifyLegacyDocument(collectionName, id, data, targetOrgId);
    categories[result.category] = (categories[result.category] || 0) + 1;
    if (result.orgId) {
      distinctOrgIds[result.orgId] = (distinctOrgIds[result.orgId] || 0) + 1;
    }

    if (collectionName === 'shops' && data && typeof data === 'object') {
      const st = typeof data.status === 'string' && KNOWN_SHOP_STATUSES.has(data.status)
        ? data.status
        : 'unknown';
      shopStatuses[st]++;
      const hasRoute = typeof data.routeId === 'string' && data.routeId.trim().length > 0;
      const hasAssigned = Array.isArray(data.assignedSalesmanUids) && data.assignedSalesmanUids.length > 0;
      if (hasRoute) shopsWithRouteId++;
      if (hasAssigned) shopsWithAssignedSalesmen++;
      if (!hasRoute && !hasAssigned) shopsMissingRouteAndSalesmen++;
    }

    if (collectionName === 'users' && data && typeof data === 'object') {
      if (data.active === true) activeUsersCount++;
    }

    if (collectionName === 'admins' && data && typeof data === 'object') {
      if (data.active === false) inactiveAdminsCount++;
      else activeAdminsCount++;
    }

    if (collectionName === 'routes' && data && typeof data === 'object') {
      if (Array.isArray(data.salesmanUids) && data.salesmanUids.length > 1) {
        multiSalesmanRoutesCount++;
      }
    }
  }

  return {
    collection: collectionName,
    group: FIELD_OPS_10_COLLECTIONS.includes(collectionName) ? 'field_ops' : 'business_suite',
    scannedDocs: docs.length,
    truncated,
    categories,
    missingOrganizationId:
      categories.legacy_untagged_attributable +
      categories.ownership_uncertain +
      (SYSTEM_OR_EPHEMERAL_COLLECTIONS.has(collectionName)
        ? docs.filter((d) => !d.data?.organizationId).length
        : 0),
    distinctOrgIds,
    ...(collectionName === 'shops'
      ? {
          shopBreakdown: {
            statuses: shopStatuses,
            withRouteId: shopsWithRouteId,
            withAssignedSalesmanUids: shopsWithAssignedSalesmen,
            missingRouteAndSalesmen: shopsMissingRouteAndSalesmen,
          },
        }
      : {}),
    ...(collectionName === 'users' ? { activeUsersCount } : {}),
    ...(collectionName === 'admins' ? { activeAdminsCount, inactiveAdminsCount } : {}),
    ...(collectionName === 'routes' ? { multiSalesmanRoutesCount } : {}),
  };
}

export function detectAdcCredentials(env = process.env) {
  if (env.FIRESTORE_EMULATOR_HOST) {
    return { available: true, source: 'firestore_emulator' };
  }
  const explicit = env.GOOGLE_APPLICATION_CREDENTIALS;
  if (explicit && fs.existsSync(explicit)) {
    return { available: true, source: 'google_application_credentials' };
  }
  const gcloudAdc = path.join(os.homedir(), '.config', 'gcloud', 'application_default_credentials.json');
  if (fs.existsSync(gcloudAdc)) {
    return { available: true, source: 'gcloud_adc' };
  }
  return { available: false, source: 'none' };
}

async function scanCollectionBounded(db, colName, { pageSize, maxDocs }) {
  const docs = [];
  let lastId = null;
  let truncated = false;

  while (docs.length < maxDocs) {
    const remaining = maxDocs - docs.length;
    const fetchLimit = Math.min(pageSize, remaining + 1);
    let q = db.collection(colName).orderBy(FieldPath.documentId()).limit(fetchLimit);
    if (lastId) {
      q = q.startAfter(lastId);
    }
    const snap = await q.get();
    if (snap.empty) break;

    const hitCap = snap.docs.length > remaining;
    const slice = hitCap ? snap.docs.slice(0, remaining) : snap.docs;
    for (const d of slice) {
      docs.push({ id: d.id, data: d.data() });
    }
    lastId = slice[slice.length - 1]?.id ?? null;

    if (hitCap) {
      truncated = true;
      break;
    }
    if (snap.docs.length < fetchLimit) break;
  }

  return { docs, truncated };
}

async function inventorySingleProject(projectId, { pageSize, maxDocs, orgId }) {
  const cleanProject = assertSafeInventoryProject(projectId);
  const appName = `karavali-ro-inventory-${cleanProject}-${Date.now()}`;
  const isEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  const app = initializeApp(
    isEmulator
      ? { projectId: cleanProject }
      : { credential: applicationDefault(), projectId: cleanProject },
    appName,
  );
  const db = getFirestore(app);

  try {
    const collections = [];
    const totals = {
      scannedDocs: 0,
      truncatedCollections: 0,
      already_tagged_default_org: 0,
      tagged_other_org: 0,
      legacy_untagged_attributable: 0,
      ownership_uncertain: 0,
      system_or_ephemeral: 0,
    };

    for (const colName of ALL_28_COLLECTIONS) {
      const { docs, truncated } = await scanCollectionBounded(db, colName, { pageSize, maxDocs });
      const summary = summarizeCollectionInventory(colName, docs, {
        truncated,
        targetOrgId: orgId,
      });
      collections.push(summary);
      totals.scannedDocs += summary.scannedDocs;
      if (truncated) totals.truncatedCollections++;
      for (const k of Object.keys(summary.categories)) {
        totals[k] = (totals[k] || 0) + summary.categories[k];
      }
    }

    return {
      mode: 'read_only_inventory',
      projectId: cleanProject,
      targetOrganizationId: orgId,
      source: isEmulator ? 'firestore_emulator' : 'live_firestore_read_only',
      pageSize,
      maxDocsPerCollection: maxDocs,
      totalCollectionsChecked: ALL_28_COLLECTIONS.length,
      generatedAt: new Date().toISOString(),
      totals,
      collections,
    };
  } finally {
    if (getApps().some((a) => a.name === appName)) {
      await deleteApp(app);
    }
  }
}

export function formatComparisonMarkdown(leftReport, rightReport) {
  const leftByCol = new Map(leftReport.collections.map((c) => [c.collection, c]));
  const rightByCol = new Map(rightReport.collections.map((c) => [c.collection, c]));
  const lines = [
    `# Read-Only Firestore Inventory Comparison (${leftReport.projectId} vs ${rightReport.projectId})`,
    '',
    `Generated: ${new Date().toISOString()} | Target Org: \`${leftReport.targetOrganizationId}\` | PII Redacted: YES`,
    '',
    `| Collection | Group | ${leftReport.projectId} Docs | ${leftReport.projectId} Untagged | ${rightReport.projectId} Docs | ${rightReport.projectId} Untagged | Uncertain (${rightReport.projectId}) |`,
    '|---|---|---:|---:|---:|---:|---:|',
  ];

  for (const colName of ALL_28_COLLECTIONS) {
    const l = leftByCol.get(colName);
    const r = rightByCol.get(colName);
    lines.push(
      `| \`${colName}\` | ${l?.group ?? r?.group ?? ''} | ${l?.scannedDocs ?? 0}${l?.truncated ? '+' : ''} | ${l?.missingOrganizationId ?? 0} | ${r?.scannedDocs ?? 0}${r?.truncated ? '+' : ''} | ${r?.missingOrganizationId ?? 0} | ${r?.categories?.ownership_uncertain ?? 0} |`,
    );
  }

  lines.push('');
  lines.push(
    `**Totals**: \`${leftReport.projectId}\` = ${leftReport.totals.scannedDocs} docs (${leftReport.totals.legacy_untagged_attributable} attributable untagged); \`${rightReport.projectId}\` = ${rightReport.totals.scannedDocs} docs (${rightReport.totals.legacy_untagged_attributable} attributable untagged, ${rightReport.totals.ownership_uncertain} uncertain).`,
  );
  return lines.join('\n');
}

function parseArgs(argv) {
  const flags = argv.slice(2);
  let projectId = 'karavali-feild-route';
  let orgId = DEFAULT_ORG_ID;
  let pageSize = 250;
  let maxDocs = 2500;
  const compare = flags.includes('--compare');
  const json = flags.includes('--json');

  for (const f of flags) {
    if (f.startsWith('--project=')) projectId = f.slice('--project='.length).trim();
    if (f.startsWith('--org=')) orgId = f.slice('--org='.length).trim();
    if (f.startsWith('--page-size=')) pageSize = Math.max(10, Math.min(500, Number(f.slice('--page-size='.length)) || 250));
    if (f.startsWith('--max-docs=')) maxDocs = Math.max(1, Math.min(25000, Number(f.slice('--max-docs='.length)) || 2500));
  }

  return { projectId, orgId, pageSize, maxDocs, compare, json };
}

async function main() {
  const opts = parseArgs(process.argv);
  const adc = detectAdcCredentials();

  if (!adc.available) {
    console.log(
      JSON.stringify(
        {
          status: 'BLOCKED (NO_AUTHORIZED_CREDENTIALS)',
          mode: 'read_only_inventory',
          projectsRequested: opts.compare ? KNOWN_LIVE_PROJECTS : [opts.projectId],
          reason: 'No Application Default Credentials (ADC) or GOOGLE_APPLICATION_CREDENTIALS detected.',
          requiredSetup: [
            'gcloud auth application-default login',
            'gcloud auth application-default set-quota-project karavali-feild-route',
            'node scripts/inventory-live-projects.mjs --compare',
          ],
          note: 'Zero live projects were contacted or modified.',
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  if (opts.compare) {
    const [legacyReport, routeReport] = await Promise.all([
      inventorySingleProject('karavali-feild', opts),
      inventorySingleProject('karavali-feild-route', opts),
    ]);
    if (opts.json) {
      console.log(JSON.stringify({ legacyProject: legacyReport, activeWebProject: routeReport }, null, 2));
    } else {
      console.log(formatComparisonMarkdown(legacyReport, routeReport));
    }
    return;
  }

  const single = await inventorySingleProject(opts.projectId, opts);
  if (opts.json) {
    console.log(JSON.stringify(single, null, 2));
  } else {
    console.log(`\n=== Read-Only Inventory: ${single.projectId} (${single.totalCollectionsChecked} collections) ===`);
    console.log(`Scanned Docs: ${single.totals.scannedDocs} | Attributable Untagged: ${single.totals.legacy_untagged_attributable} | Other Org: ${single.totals.tagged_other_org} | Uncertain: ${single.totals.ownership_uncertain}`);
    for (const c of single.collections) {
      if (c.scannedDocs === 0) continue;
      console.log(
        `  - ${c.collection}: ${c.scannedDocs}${c.truncated ? '+' : ''} docs (taggedDefault=${c.categories.already_tagged_default_org}, untaggedAttributable=${c.categories.legacy_untagged_attributable}, otherOrg=${c.categories.tagged_other_org}, uncertain=${c.categories.ownership_uncertain})`,
      );
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('[inventory-live-projects] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
