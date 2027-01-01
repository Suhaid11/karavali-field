#!/usr/bin/env node
/**
 * Phase 5.10 (Part 5.2) — Controlled Production Organization Backfill Tool
 *
 * Separate from the Emulator-only `scripts/migrate-org-and-shops.mjs` script.
 * Backfills `organizationId` ONLY on verified `legacy_untagged_attributable` documents
 * in `karavali-feild-route` after owner approval, backup, and dry-run review.
 *
 * NON-NEGOTIABLE SAFETY GUARDRAILS:
 *  - DRY-RUN BY DEFAULT (zero writes unless `--apply` is explicitly supplied).
 *  - `--apply` is STRICTLY LOCKED to `karavali-feild-route` ONLY, and requires BOTH:
 *      `--project=karavali-feild-route` AND `--confirm-project=karavali-feild-route`
 *      AND an explicit `--collections=<col1,col2,...>` allowlist.
 *  - `karavali-feild` (previous live project) is HARD-BLOCKED from `--apply`.
 *  - `kinetic-surface-v4flp` is HARD-BLOCKED from ALL operations (even dry-run).
 *  - `demo-karavali-feild` is rejected here (use `scripts/migrate-org-and-shops.mjs` for Emulator).
 *  - Skips `already_tagged_default_org`, `tagged_other_org`, `ownership_uncertain`, and
 *    system/ephemeral collections (`activeVisits`, `idempotencyKeys`, `migrationManifests`)
 *    unless explicitly opted in with `--include-system-collections`.
 *  - Uses paginated reads, 200-doc max batches, `lastUpdateTime` conflict detection,
 *    SHA-256 before/after document hashes, retries, checkpoint/resume, post-write
 *    verification, and emits a PII-free rollback manifest.
 *
 * Usage:
 *   # Step 1: Dry-run (default, zero writes)
 *   node scripts/migrate-org-production.mjs --project=karavali-feild-route --collections=shops,routes,users,admins
 *
 *   # Step 2: Controlled apply (after backup + dry-run sign-off)
 *   node scripts/migrate-org-production.mjs --project=karavali-feild-route --confirm-project=karavali-feild-route \
 *     --collections=shops,routes,users,admins --apply --manifest-out=./rollback-manifest.json
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { initializeApp, deleteApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getFirestore, FieldPath, FieldValue } from 'firebase-admin/firestore';
import {
  ALL_28_COLLECTIONS,
  DEFAULT_ORG_ID,
  FORBIDDEN_PROJECTS,
  SYSTEM_OR_EPHEMERAL_COLLECTIONS,
  classifyLegacyDocument,
  detectAdcCredentials,
} from './inventory-live-projects.mjs';

export const ALLOWED_PRODUCTION_MIGRATION_PROJECT = 'karavali-feild-route';
export const READ_ONLY_LEGACY_PROJECT = 'karavali-feild';
export const EMULATOR_ONLY_PROJECT = 'demo-karavali-feild';
export const MAX_BATCH_SIZE = 200;

const ALL_28_SET = new Set(ALL_28_COLLECTIONS);
const VALID_ORG_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export function canonicalizeForHash(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'object' && typeof value.toMillis === 'function') {
    return { __tsMs: value.toMillis() };
  }
  if (value instanceof Date) {
    return { __dateIso: value.toISOString() };
  }
  if (Array.isArray(value)) {
    return value.map((v) => canonicalizeForHash(v));
  }
  if (typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalizeForHash(value[key]);
    }
    return sorted;
  }
  return value;
}

export function computeDocumentSha256(docData) {
  const canonical = JSON.stringify(canonicalizeForHash(docData ?? {}));
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function assertProductionMigrationPolicy({
  projectId,
  confirmProject,
  apply,
  collections,
  orgId = DEFAULT_ORG_ID,
  includeSystemCollections = false,
}) {
  const cleanProject = typeof projectId === 'string' ? projectId.trim() : '';
  if (!cleanProject) {
    throw new Error('PROJECT_ID_REQUIRED: Specify --project=karavali-feild-route.');
  }
  if (FORBIDDEN_PROJECTS.has(cleanProject)) {
    throw new Error(`FORBIDDEN_PROJECT_BLOCKED: Refusing any operation on "${cleanProject}".`);
  }
  if (cleanProject === EMULATOR_ONLY_PROJECT) {
    throw new Error(
      `EMULATOR_PROJECT_USE_EMULATOR_SCRIPT: "${EMULATOR_ONLY_PROJECT}" must use scripts/migrate-org-and-shops.mjs.`,
    );
  }
  if (!VALID_ORG_ID_RE.test(orgId)) {
    throw new Error(`INVALID_ORG_ID: "${orgId}" is not a valid organizationId.`);
  }
  if (!Array.isArray(collections) || collections.length === 0) {
    throw new Error(
      'COLLECTIONS_ALLOWLIST_REQUIRED: Specify an explicit --collections=<col1,col2> allowlist.',
    );
  }

  const normalizedCollections = [];
  for (const col of collections) {
    const c = String(col).trim();
    if (!ALL_28_SET.has(c)) {
      throw new Error(`UNKNOWN_COLLECTION_BLOCKED: "${c}" is not in the canonical 28-collection registry.`);
    }
    if (SYSTEM_OR_EPHEMERAL_COLLECTIONS.has(c) && !includeSystemCollections) {
      throw new Error(
        `SYSTEM_COLLECTION_BLOCKED: "${c}" is a system/ephemeral collection. Pass --include-system-collections only if explicitly approved.`,
      );
    }
    if (!normalizedCollections.includes(c)) normalizedCollections.push(c);
  }

  if (apply) {
    if (cleanProject === READ_ONLY_LEGACY_PROJECT) {
      throw new Error(
        `LEGACY_PROJECT_READ_ONLY: "${READ_ONLY_LEGACY_PROJECT}" is strictly read-only and may NEVER be mutated.`,
      );
    }
    if (cleanProject !== ALLOWED_PRODUCTION_MIGRATION_PROJECT) {
      throw new Error(
        `UNAPPROVED_PRODUCTION_TARGET: --apply is strictly restricted to "${ALLOWED_PRODUCTION_MIGRATION_PROJECT}" (got "${cleanProject}").`,
      );
    }
    if (confirmProject !== ALLOWED_PRODUCTION_MIGRATION_PROJECT) {
      throw new Error(
        `CONFIRM_PROJECT_MISMATCH: --apply requires --confirm-project=${ALLOWED_PRODUCTION_MIGRATION_PROJECT}.`,
      );
    }
  }

  return {
    projectId: cleanProject,
    collections: normalizedCollections,
    orgId,
  };
}

/**
 * Computes the exact idempotent migration patch for a single document.
 * Returns null if the document must be skipped (already tagged, other org, uncertain, or system).
 */
export function buildProductionBackfillPlan(
  collectionName,
  docId,
  data,
  {
    targetOrgId = DEFAULT_ORG_ID,
    normalizeLegacyApprovedShops = false,
    includeSystemCollections = false,
  } = {},
) {
  const classification = classifyLegacyDocument(collectionName, docId, data, targetOrgId);

  if (classification.category === 'tagged_other_org') {
    return { action: 'skip', classification, patch: null, previousFields: null };
  }
  if (classification.category === 'ownership_uncertain') {
    return { action: 'skip', classification, patch: null, previousFields: null };
  }
  if (classification.category === 'system_or_ephemeral' && !includeSystemCollections) {
    return { action: 'skip', classification, patch: null, previousFields: null };
  }

  const patch = {};
  const previousFields = {};

  if (classification.category === 'legacy_untagged_attributable') {
    patch.organizationId = targetOrgId;
    previousFields.organizationId = null;
  } else if (
    classification.category === 'system_or_ephemeral' &&
    includeSystemCollections &&
    !data?.organizationId
  ) {
    patch.organizationId = targetOrgId;
    previousFields.organizationId = null;
  }

  if (
    collectionName === 'shops' &&
    normalizeLegacyApprovedShops &&
    data?.status === 'approved' &&
    (classification.category === 'already_tagged_default_org' ||
      classification.category === 'legacy_untagged_attributable')
  ) {
    patch.status = 'active';
    previousFields.status = 'approved';
  }

  if (Object.keys(patch).length === 0) {
    return { action: 'skip', classification, patch: null, previousFields: null };
  }

  return {
    action: 'update',
    classification,
    patch,
    previousFields,
    beforeHash: computeDocumentSha256(data),
  };
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function commitBatchWithRetry(batchOps, db, maxRetries = 3) {
  let attempt = 0;
  while (true) {
    attempt++;
    try {
      const batch = db.batch();
      for (const op of batchOps) {
        batch.update(
          op.ref,
          { ...op.patch, updatedAt: FieldValue.serverTimestamp() },
          op.updateTime ? { lastUpdateTime: op.updateTime } : undefined,
        );
      }
      await batch.commit();
      return;
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? Number(err.code) : 0;
      // gRPC FAILED_PRECONDITION (9) or ALREADY_EXISTS (6) indicates concurrent write conflict -> do not retry blindly
      if (code === 9 || attempt >= maxRetries) {
        throw err;
      }
      await sleep(250 * 2 ** (attempt - 1));
    }
  }
}

function parseArgs(argv) {
  const flags = argv.slice(2);
  let projectId = '';
  let confirmProject = '';
  let orgId = DEFAULT_ORG_ID;
  let collectionsRaw = '';
  let batchSize = MAX_BATCH_SIZE;
  let pageSize = 250;
  let checkpointPath = '';
  let manifestOut = '';

  for (const f of flags) {
    if (f.startsWith('--project=')) projectId = f.slice('--project='.length).trim();
    if (f.startsWith('--confirm-project=')) confirmProject = f.slice('--confirm-project='.length).trim();
    if (f.startsWith('--org=')) orgId = f.slice('--org='.length).trim();
    if (f.startsWith('--collections=')) collectionsRaw = f.slice('--collections='.length).trim();
    if (f.startsWith('--batch-size=')) {
      batchSize = Math.max(1, Math.min(MAX_BATCH_SIZE, Number(f.slice('--batch-size='.length)) || MAX_BATCH_SIZE));
    }
    if (f.startsWith('--page-size=')) {
      pageSize = Math.max(10, Math.min(500, Number(f.slice('--page-size='.length)) || 250));
    }
    if (f.startsWith('--checkpoint=')) checkpointPath = f.slice('--checkpoint='.length).trim();
    if (f.startsWith('--manifest-out=')) manifestOut = f.slice('--manifest-out='.length).trim();
  }

  return {
    projectId,
    confirmProject,
    orgId,
    collections: collectionsRaw ? collectionsRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
    apply: flags.includes('--apply'),
    normalizeLegacyApprovedShops: flags.includes('--normalize-legacy-approved-shops'),
    includeSystemCollections: flags.includes('--include-system-collections'),
    batchSize,
    pageSize,
    checkpointPath,
    manifestOut,
    json: flags.includes('--json'),
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  const policy = assertProductionMigrationPolicy(opts);
  const adc = detectAdcCredentials();

  if (!adc.available) {
    console.log(
      JSON.stringify(
        {
          status: 'BLOCKED (NO_AUTHORIZED_CREDENTIALS)',
          mode: opts.apply ? 'apply_blocked' : 'dry_run_blocked',
          projectId: policy.projectId,
          collections: policy.collections,
          reason: 'No Application Default Credentials (ADC) or GOOGLE_APPLICATION_CREDENTIALS detected.',
          requiredSetup: [
            'gcloud auth application-default login',
            'gcloud auth application-default set-quota-project karavali-feild-route',
          ],
          note: 'Zero documents were contacted or modified.',
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  let checkpoint = {};
  if (opts.checkpointPath) {
    try {
      checkpoint = JSON.parse(await fs.readFile(opts.checkpointPath, 'utf8'));
    } catch {
      checkpoint = {};
    }
  }

  const appName = `karavali-prod-migrate-${Date.now()}`;
  const isEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  const app = initializeApp(
    isEmulator
      ? { projectId: policy.projectId }
      : { credential: applicationDefault(), projectId: policy.projectId },
    appName,
  );
  const db = getFirestore(app);

  const manifest = {
    schemaVersion: 1,
    phase: '5.10',
    mode: opts.apply ? 'controlled_production_apply' : 'dry_run_read_only',
    projectId: policy.projectId,
    targetOrganizationId: policy.orgId,
    collectionsAllowlist: policy.collections,
    startedAt: new Date().toISOString(),
    completedAt: null,
    summary: {
      scanned: 0,
      plannedUpdates: 0,
      appliedUpdates: 0,
      verifiedUpdates: 0,
      skippedAlreadyTagged: 0,
      skippedOtherOrg: 0,
      skippedUncertain: 0,
      skippedSystem: 0,
      conflictErrors: 0,
    },
    entries: [],
  };

  try {
    for (const colName of policy.collections) {
      let lastId = checkpoint[colName] || null;
      let pendingBatch = [];

      while (true) {
        let q = db.collection(colName).orderBy(FieldPath.documentId()).limit(opts.pageSize);
        if (lastId) q = q.startAfter(lastId);
        const snap = await q.get();
        if (snap.empty) break;

        for (const docSnap of snap.docs) {
          manifest.summary.scanned++;
          const plan = buildProductionBackfillPlan(colName, docSnap.id, docSnap.data(), {
            targetOrgId: policy.orgId,
            normalizeLegacyApprovedShops: opts.normalizeLegacyApprovedShops,
            includeSystemCollections: opts.includeSystemCollections,
          });

          if (plan.action === 'skip') {
            if (plan.classification.category === 'already_tagged_default_org') manifest.summary.skippedAlreadyTagged++;
            else if (plan.classification.category === 'tagged_other_org') manifest.summary.skippedOtherOrg++;
            else if (plan.classification.category === 'ownership_uncertain') manifest.summary.skippedUncertain++;
            else manifest.summary.skippedSystem++;
            continue;
          }

          manifest.summary.plannedUpdates++;
          const entry = {
            collection: colName,
            docId: docSnap.id,
            beforeHash: plan.beforeHash,
            previousFields: plan.previousFields,
            appliedPatch: plan.patch,
            afterHash: null,
            verified: false,
            status: opts.apply ? 'pending' : 'dry_run_planned',
          };
          manifest.entries.push(entry);

          if (opts.apply) {
            pendingBatch.push({
              ref: docSnap.ref,
              patch: plan.patch,
              updateTime: docSnap.updateTime,
              entry,
            });
            if (pendingBatch.length >= opts.batchSize) {
              await flushBatch(pendingBatch, db, manifest, policy.orgId);
              pendingBatch = [];
            }
          }
        }

        lastId = snap.docs[snap.docs.length - 1].id;
        if (opts.checkpointPath) {
          checkpoint[colName] = lastId;
          await fs.writeFile(opts.checkpointPath, JSON.stringify(checkpoint, null, 2), 'utf8');
        }
        if (snap.docs.length < opts.pageSize) break;
      }

      if (opts.apply && pendingBatch.length > 0) {
        await flushBatch(pendingBatch, db, manifest, policy.orgId);
      }
    }

    manifest.completedAt = new Date().toISOString();
    if (opts.manifestOut) {
      await fs.writeFile(opts.manifestOut, JSON.stringify(manifest, null, 2), 'utf8');
    }

    if (opts.json) {
      console.log(JSON.stringify(manifest, null, 2));
    } else {
      console.log(`\n=== Phase 5.10 Production Migration (${manifest.mode}) ===`);
      console.log(`Project: ${manifest.projectId} | Target Org: ${manifest.targetOrganizationId}`);
      console.log(`Collections: ${manifest.collectionsAllowlist.join(', ')}`);
      console.log(`Summary: ${JSON.stringify(manifest.summary)}`);
      if (opts.manifestOut) {
        console.log(`Rollback manifest written to: ${opts.manifestOut}`);
      }
      if (!opts.apply) {
        console.log('Dry-run complete. Zero documents were modified.');
      }
    }
  } finally {
    if (getApps().some((a) => a.name === appName)) {
      await deleteApp(app);
    }
  }
}

async function flushBatch(pendingBatch, db, manifest, expectedOrgId) {
  try {
    await commitBatchWithRetry(pendingBatch, db);
    for (const op of pendingBatch) {
      op.entry.status = 'applied';
      manifest.summary.appliedUpdates++;
    }
    // Post-write verification read-back
    const refs = pendingBatch.map((op) => op.ref);
    const snaps = await db.getAll(...refs);
    for (let i = 0; i < snaps.length; i++) {
      const s = snaps[i];
      const op = pendingBatch[i];
      const afterData = s.data();
      op.entry.afterHash = computeDocumentSha256(afterData);
      op.entry.verified = Boolean(s.exists && afterData?.organizationId === expectedOrgId);
      if (op.entry.verified) manifest.summary.verifiedUpdates++;
    }
  } catch (err) {
    manifest.summary.conflictErrors++;
    for (const op of pendingBatch) {
      op.entry.status = 'failed_conflict_or_error';
    }
    throw err;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('[migrate-org-production] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
