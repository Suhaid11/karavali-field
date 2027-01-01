#!/usr/bin/env node
/**
 * Phase 5.10 (Part 7) — Narrow, Auditable Production Admin Provisioning CLI
 *
 * Uses Firebase Admin SDK with Application Default Credentials (ADC) — never uses
 * downloaded service account JSON keys committed to the repository.
 *
 * NON-NEGOTIABLE SAFETY GUARDRAILS:
 *  - DRY-RUN BY DEFAULT (zero Auth or Firestore mutations unless `--apply` is passed).
 *  - `--apply` is STRICTLY LOCKED to `karavali-feild-route` ONLY with
 *      `--project=karavali-feild-route --confirm-project=karavali-feild-route`.
 *  - Explicit UID list only (`--uids=uid1,uid2`), maximum 5 UIDs per invocation.
 *  - Zero hardcoded personal emails or UIDs.
 *  - Verifies every target UID exists in Firebase Auth and is NOT disabled.
 *  - PRESERVES unrelated custom claims by reading existing `user.customClaims` and
 *    merging `{ ...existingClaims, role: 'admin', organizationId }`.
 *  - Merges `users/{uid}` without clobbering unrelated fields, and syncs `admins/{uid}`.
 *  - Verifies resulting Auth claims + `users/{uid}` + `admins/{uid}` post-write.
 *  - Prints ZERO emails, phone numbers, tokens, or API keys.
 *
 * Usage:
 *   # Step 1: Dry-run inspection
 *   node scripts/provision-live-admins.mjs --project=karavali-feild-route --uids=<UID_1>,<UID_2>
 *
 *   # Step 2: Controlled apply
 *   node scripts/provision-live-admins.mjs --project=karavali-feild-route \
 *     --confirm-project=karavali-feild-route --uids=<UID_1>,<UID_2> --actor-uid=<ACTOR_UID> --apply
 */

import { initializeApp, deleteApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import {
  DEFAULT_ORG_ID,
  FORBIDDEN_PROJECTS,
  detectAdcCredentials,
} from './inventory-live-projects.mjs';

export const ALLOWED_ADMIN_PROVISION_PROJECT = 'karavali-feild-route';
export const READ_ONLY_LEGACY_PROJECT = 'karavali-feild';
export const MAX_UIDS_PER_RUN = 5;

const VALID_UID_RE = /^[a-zA-Z0-9_-]{3,128}$/;
const VALID_ORG_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export function assertAdminProvisionPolicy({
  projectId,
  confirmProject,
  uids,
  apply,
  orgId = DEFAULT_ORG_ID,
  actorUid = 'cli_owner_adc',
  allowSelfBootstrap = false,
}) {
  const cleanProject = typeof projectId === 'string' ? projectId.trim() : '';
  if (!cleanProject) {
    throw new Error('PROJECT_ID_REQUIRED: Specify --project=karavali-feild-route.');
  }
  if (FORBIDDEN_PROJECTS.has(cleanProject)) {
    throw new Error(`FORBIDDEN_PROJECT_BLOCKED: Refusing any operation on "${cleanProject}".`);
  }
  if (!VALID_ORG_ID_RE.test(orgId)) {
    throw new Error(`INVALID_ORG_ID: "${orgId}" is not a valid organizationId.`);
  }
  if (!VALID_UID_RE.test(actorUid)) {
    throw new Error(`INVALID_ACTOR_UID: "${actorUid}" is not a valid UID.`);
  }

  const normalizedUids = Array.from(
    new Set((Array.isArray(uids) ? uids : []).map((u) => String(u).trim()).filter(Boolean)),
  );
  if (normalizedUids.length === 0) {
    throw new Error('UIDS_REQUIRED: Provide explicit Firebase Auth UIDs via --uids=uid1,uid2.');
  }
  if (normalizedUids.length > MAX_UIDS_PER_RUN) {
    throw new Error(
      `MAX_UIDS_EXCEEDED: At most ${MAX_UIDS_PER_RUN} UIDs may be provisioned per run (got ${normalizedUids.length}).`,
    );
  }
  for (const uid of normalizedUids) {
    if (!VALID_UID_RE.test(uid)) {
      throw new Error(`INVALID_TARGET_UID: "${uid}" failed UID format validation.`);
    }
  }
  if (normalizedUids.includes(actorUid) && !allowSelfBootstrap) {
    throw new Error(
      `SELF_ACTOR_REQUIRES_EXPLICIT_ACK: actorUid "${actorUid}" matches a target UID in --uids. Omit --actor-uid to record distinct ADC operator "cli_owner_adc" (recommended), supply a separate existing Admin UID, or pass --allow-self-bootstrap explicitly.`,
    );
  }

  if (apply) {
    if (cleanProject === READ_ONLY_LEGACY_PROJECT) {
      throw new Error(
        `LEGACY_PROJECT_READ_ONLY: "${READ_ONLY_LEGACY_PROJECT}" may NEVER be mutated.`,
      );
    }
    if (cleanProject !== ALLOWED_ADMIN_PROVISION_PROJECT) {
      throw new Error(
        `UNAPPROVED_PROVISION_TARGET: --apply is strictly restricted to "${ALLOWED_ADMIN_PROVISION_PROJECT}" (got "${cleanProject}").`,
      );
    }
    if (confirmProject !== ALLOWED_ADMIN_PROVISION_PROJECT) {
      throw new Error(
        `CONFIRM_PROJECT_MISMATCH: --apply requires --confirm-project=${ALLOWED_ADMIN_PROVISION_PROJECT}.`,
      );
    }
  }

  return {
    projectId: cleanProject,
    uids: normalizedUids,
    orgId,
    actorUid,
  };
}

/**
 * Pure claim-merge helper: preserves ALL unrelated custom claims while setting
 * authoritative `role: 'admin'` and `organizationId`.
 */
export function mergeAdminCustomClaims(existingClaims, orgId = DEFAULT_ORG_ID) {
  const base =
    existingClaims && typeof existingClaims === 'object' && !Array.isArray(existingClaims)
      ? { ...existingClaims }
      : {};
  return {
    ...base,
    role: 'admin',
    organizationId: orgId,
  };
}

/**
 * Pure Firestore document patch builder preserving unrelated fields via merge writes.
 */
export function buildAdminProvisionDocPayloads({
  uid,
  authEmail,
  authDisplayName,
  existingUserDoc,
  existingAdminDoc,
  orgId = DEFAULT_ORG_ID,
  actorUid = 'cli_owner_adc',
  nowValue,
}) {
  const resolvedEmail = (authEmail || existingUserDoc?.email || existingAdminDoc?.email || '').trim().toLowerCase();
  if (!resolvedEmail) {
    throw new Error(`AUTH_EMAIL_REQUIRED: Auth record for UID "${uid}" has no email address.`);
  }
  const resolvedName = (
    existingUserDoc?.displayName ||
    authDisplayName ||
    'Administrator'
  )
    .trim()
    .slice(0, 100);

  const userPayload = {
    uid,
    email: resolvedEmail,
    displayName: resolvedName || 'Administrator',
    phone: typeof existingUserDoc?.phone === 'string' ? existingUserDoc.phone : '',
    role: 'admin',
    active: true,
    organizationId: orgId,
    updatedByUid: actorUid,
    updatedAt: nowValue,
    ...(existingUserDoc?.createdAt ? {} : { createdAt: nowValue }),
  };

  const adminPayload = {
    uid,
    email: resolvedEmail,
    organizationId: orgId,
    active: true,
    grantedByUid: actorUid,
    updatedAt: nowValue,
    ...(existingAdminDoc?.grantedAt ? {} : { grantedAt: nowValue }),
  };

  return { userPayload, adminPayload };
}

function parseArgs(argv) {
  const flags = argv.slice(2);
  let projectId = '';
  let confirmProject = '';
  let uidsRaw = '';
  let orgId = DEFAULT_ORG_ID;
  let actorUid = 'cli_owner_adc';

  for (const f of flags) {
    if (f.startsWith('--project=')) projectId = f.slice('--project='.length).trim();
    if (f.startsWith('--confirm-project=')) confirmProject = f.slice('--confirm-project='.length).trim();
    if (f.startsWith('--uids=')) uidsRaw = f.slice('--uids='.length).trim();
    if (f.startsWith('--org=')) orgId = f.slice('--org='.length).trim();
    if (f.startsWith('--actor-uid=')) actorUid = f.slice('--actor-uid='.length).trim();
  }

  return {
    projectId,
    confirmProject,
    uids: uidsRaw ? uidsRaw.split(',').map((u) => u.trim()).filter(Boolean) : [],
    orgId,
    actorUid,
    allowSelfBootstrap: flags.includes('--allow-self-bootstrap'),
    apply: flags.includes('--apply'),
    json: flags.includes('--json'),
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  const policy = assertAdminProvisionPolicy(opts);
  const adc = detectAdcCredentials();

  if (!adc.available) {
    console.log(
      JSON.stringify(
        {
          status: 'BLOCKED (NO_AUTHORIZED_CREDENTIALS)',
          mode: opts.apply ? 'apply_blocked' : 'dry_run_blocked',
          projectId: policy.projectId,
          targetUidCount: policy.uids.length,
          reason: 'No Application Default Credentials (ADC) detected.',
          requiredSetup: [
            'gcloud auth application-default login',
            'gcloud auth application-default set-quota-project karavali-feild-route',
          ],
          note: 'Zero Auth claims or Firestore documents were modified.',
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  const appName = `karavali-provision-admins-${Date.now()}`;
  const isEmulator = Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST);
  const app = initializeApp(
    isEmulator
      ? { projectId: policy.projectId }
      : { credential: applicationDefault(), projectId: policy.projectId },
    appName,
  );
  const auth = getAuth(app);
  const db = getFirestore(app);

  const auditReport = {
    phase: '5.10',
    mode: opts.apply ? 'apply_production_admins' : 'dry_run_read_only',
    projectId: policy.projectId,
    targetOrganizationId: policy.orgId,
    actorUid: policy.actorUid,
    executedAt: new Date().toISOString(),
    piiRedacted: true,
    results: [],
    postActionReminder:
      'Every promoted Admin must force-refresh their Firebase Auth token (`await currentUser.getIdToken(true)` or click Refresh Permissions / sign out and back in).',
  };

  try {
    for (const uid of policy.uids) {
      const userRecord = await auth.getUser(uid);
      if (userRecord.disabled) {
        throw new Error(`AUTH_USER_DISABLED: Target UID "${uid}" is disabled in Firebase Auth.`);
      }
      if (!userRecord.emailVerified) {
        throw new Error(
          `AUTH_EMAIL_UNVERIFIED: Target UID "${uid}" does not have emailVerified=true (required by firestore.rules isVerified()).`,
        );
      }

      const [userSnap, adminSnap] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('admins').doc(uid).get(),
      ]);

      const existingClaims = userRecord.customClaims || {};
      const mergedClaims = mergeAdminCustomClaims(existingClaims, policy.orgId);
      const preservedCustomClaimKeys = Object.keys(existingClaims).filter(
        (k) => k !== 'role' && k !== 'organizationId',
      );

      const { userPayload, adminPayload } = buildAdminProvisionDocPayloads({
        uid,
        authEmail: userRecord.email || '',
        authDisplayName: userRecord.displayName || '',
        existingUserDoc: userSnap.exists ? userSnap.data() : null,
        existingAdminDoc: adminSnap.exists ? adminSnap.data() : null,
        orgId: policy.orgId,
        actorUid: policy.actorUid,
        nowValue: FieldValue.serverTimestamp(),
      });

      const entry = {
        uid,
        authEmailVerified: Boolean(userRecord.emailVerified),
        priorRoleClaim: existingClaims.role ?? null,
        priorOrgClaim: existingClaims.organizationId ?? null,
        preservedCustomClaimKeys,
        userDocExisted: userSnap.exists,
        adminDocExisted: adminSnap.exists,
        applied: false,
        verifiedPostWrite: false,
      };

      if (opts.apply) {
        await auth.setCustomUserClaims(uid, mergedClaims);
        await Promise.all([
          db.collection('users').doc(uid).set(userPayload, { merge: true }),
          db.collection('admins').doc(uid).set(adminPayload, { merge: true }),
        ]);
        entry.applied = true;

        // Post-write verification across all 3 authoritative layers
        const [verifiedUser, verifiedUserSnap, verifiedAdminSnap] = await Promise.all([
          auth.getUser(uid),
          db.collection('users').doc(uid).get(),
          db.collection('admins').doc(uid).get(),
        ]);
        const vClaims = verifiedUser.customClaims || {};
        const vUser = verifiedUserSnap.data();
        const vAdmin = verifiedAdminSnap.data();
        entry.verifiedPostWrite = Boolean(
          vClaims.role === 'admin' &&
            vClaims.organizationId === policy.orgId &&
            verifiedUserSnap.exists &&
            vUser?.role === 'admin' &&
            vUser?.active === true &&
            vUser?.organizationId === policy.orgId &&
            verifiedAdminSnap.exists &&
            vAdmin?.active === true &&
            vAdmin?.organizationId === policy.orgId,
        );
        if (!entry.verifiedPostWrite) {
          throw new Error(`POST_WRITE_VERIFICATION_FAILED for UID "${uid}".`);
        }
      }

      auditReport.results.push(entry);
    }

    if (opts.json) {
      console.log(JSON.stringify(auditReport, null, 2));
    } else {
      console.log(`\n=== Phase 5.10 Admin Provisioning (${auditReport.mode}) ===`);
      console.log(`Project: ${auditReport.projectId} | Org: ${auditReport.targetOrganizationId} | Actor: ${auditReport.actorUid}`);
      for (const r of auditReport.results) {
        console.log(
          `  - UID ${r.uid}: emailVerified=${r.authEmailVerified}, priorClaimRole=${r.priorRoleClaim}, preservedKeys=${JSON.stringify(r.preservedCustomClaimKeys)}, applied=${r.applied}, verified=${r.verifiedPostWrite}`,
        );
      }
      console.log(`Reminder: ${auditReport.postActionReminder}`);
    }
  } finally {
    if (getApps().some((a) => a.name === appName)) {
      await deleteApp(app);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('[provision-live-admins] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
