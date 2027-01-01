#!/usr/bin/env node
/**
 * Read-Only Firebase Authentication vs Firestore User Profile Reconciliation Tool.
 *
 * SAFETY GUARDRAILS:
 * - STRICTLY READ-ONLY: zero Auth writes, zero Firestore writes, zero claim mutations.
 * - Permanently hard-blocks forbidden project `kinetic-surface-v4flp`.
 * - Compares Firebase Auth `listUsers()` against Firestore `users/{uid}` and `admins/{uid}`
 *   to identify:
 *     - Authenticated users missing a Firestore `users/{uid}` profile (`missing_user_profile`)
 *     - Pending Salesmen awaiting Admin approval (`pending_approval`)
 *     - Active Admins missing custom claims or `admins/{uid}` record (`admin_provisioning_incomplete`)
 *     - Cross-organisation mismatches (`org_mismatch`)
 *     - Suspended or rejected accounts (`suspended`, `rejected`)
 * - Masks email addresses by default (pass `--show-emails` only in trusted owner Cloud Shell).
 *
 * Usage:
 *   node scripts/reconcile-auth-users.mjs --project=karavali-feild-route
 */

import { initializeApp, deleteApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  DEFAULT_ORG_ID,
  FORBIDDEN_PROJECTS,
  detectAdcCredentials,
} from './inventory-live-projects.mjs';

export function maskEmailForSafeReport(email) {
  if (!email || typeof email !== 'string' || !email.includes('@')) return '(no-email)';
  const [local, domain] = email.split('@');
  const visible = local.length <= 2 ? local[0] || '*' : `${local.slice(0, 2)}***`;
  return `${visible}@${domain}`;
}

export function classifyReconciliationEntry({
  authUser,
  userDoc,
  adminDoc,
  expectedOrgId = DEFAULT_ORG_ID,
}) {
  const uid = authUser.uid;
  const email = authUser.email || '';
  const claimRole =
    typeof authUser.customClaims?.role === 'string'
      ? authUser.customClaims.role.trim().toLowerCase()
      : null;
  const claimOrg =
    typeof authUser.customClaims?.organizationId === 'string'
      ? authUser.customClaims.organizationId.trim()
      : null;

  if (!userDoc) {
    return {
      uid,
      email,
      status: 'missing_user_profile',
      role: 'unregistered',
      organizationId: claimOrg || null,
      claimRole,
      hasAdminDoc: Boolean(adminDoc),
      recommendation:
        'Have this user sign in again after deploying the fix (or bootstrap a pending users/{uid} profile via Admin).',
    };
  }

  const docRole = String(userDoc.role || 'pending').trim().toLowerCase();
  const docActive = userDoc.active === true;
  const docOrg = typeof userDoc.organizationId === 'string' ? userDoc.organizationId.trim() : null;
  const docStatus =
    typeof userDoc.accountStatus === 'string'
      ? userDoc.accountStatus.trim().toLowerCase()
      : docRole === 'pending'
        ? 'pending_approval'
        : docActive
          ? 'active'
          : docRole === 'admin'
            ? 'suspended'
            : 'pending_approval';

  if (docOrg && docOrg !== expectedOrgId) {
    return {
      uid,
      email,
      status: 'org_mismatch',
      role: docRole,
      organizationId: docOrg,
      claimRole,
      hasAdminDoc: Boolean(adminDoc),
      recommendation: `users/${uid}.organizationId is "${docOrg}" (expected "${expectedOrgId}").`,
    };
  }

  if (claimOrg && docOrg && claimOrg !== docOrg) {
    return {
      uid,
      email,
      status: 'org_mismatch',
      role: docRole,
      organizationId: docOrg,
      claimRole,
      hasAdminDoc: Boolean(adminDoc),
      recommendation: `Custom claim organizationId ("${claimOrg}") does not match users/${uid} ("${docOrg}").`,
    };
  }

  // Conflicting role + status combinations (read-only detection)
  if (docRole === 'pending' && (docActive || docStatus === 'active' || Boolean(adminDoc) || claimRole === 'admin')) {
    return {
      uid,
      email,
      status: 'role_status_conflict',
      role: docRole,
      organizationId: docOrg || expectedOrgId,
      claimRole,
      hasAdminDoc: Boolean(adminDoc),
      recommendation: `Conflicting state: role="pending" cannot be active or hold Admin records/claims.`,
    };
  }

  if (docRole === 'salesman' && (Boolean(adminDoc) || claimRole === 'admin')) {
    return {
      uid,
      email,
      status: 'role_status_conflict',
      role: docRole,
      organizationId: docOrg || expectedOrgId,
      claimRole,
      hasAdminDoc: Boolean(adminDoc),
      recommendation: `Conflicting state: users/${uid} is "salesman" but admins/${uid} or admin claim is still present.`,
    };
  }

  if (docStatus === 'rejected') {
    return {
      uid,
      email,
      status: 'rejected',
      role: docRole,
      organizationId: docOrg || expectedOrgId,
      claimRole,
      hasAdminDoc: Boolean(adminDoc),
      recommendation: 'Rejected account (blocked as expected).',
    };
  }

  if (docStatus === 'suspended') {
    return {
      uid,
      email,
      status: 'suspended',
      role: docRole,
      organizationId: docOrg || expectedOrgId,
      claimRole,
      hasAdminDoc: Boolean(adminDoc),
      recommendation: 'Suspended account (blocked as expected).',
    };
  }

  if (docRole === 'pending') {
    return {
      uid,
      email,
      status: 'pending_approval',
      role: 'pending',
      organizationId: docOrg || expectedOrgId,
      claimRole,
      hasAdminDoc: false,
      recommendation: 'Visible in Team → Pending Access awaiting Admin role assignment (Salesman or Admin) or rejection.',
    };
  }

  if (docRole === 'admin') {
    const adminDocActive = Boolean(adminDoc && adminDoc.active !== false);
    if (!docActive || !adminDocActive || claimRole !== 'admin') {
      return {
        uid,
        email,
        status: 'admin_provisioning_incomplete',
        role: 'admin',
        organizationId: docOrg || expectedOrgId,
        claimRole,
        hasAdminDoc: Boolean(adminDoc),
        recommendation:
          'Run scripts/provision-live-admins.mjs so custom claim { role: "admin" }, admins/{uid}, and users/{uid} agree.',
      };
    }
    return {
      uid,
      email,
      status: 'ok_admin',
      role: 'admin',
      organizationId: docOrg || expectedOrgId,
      claimRole,
      hasAdminDoc: true,
      recommendation: 'Fully provisioned active Admin.',
    };
  }

  if (docActive && docStatus === 'active') {
    return {
      uid,
      email,
      status: 'ok_salesman',
      role: 'salesman',
      organizationId: docOrg || expectedOrgId,
      claimRole,
      hasAdminDoc: Boolean(adminDoc),
      recommendation: 'Active Salesman.',
    };
  }

  return {
    uid,
    email,
    status: 'pending_approval',
    role: 'salesman',
    organizationId: docOrg || expectedOrgId,
    claimRole,
    hasAdminDoc: Boolean(adminDoc),
    recommendation: 'Visible in Team → Pending Access awaiting Admin approval or rejection.',
  };
}

function parseCliArgs(argv) {
  const args = {
    projectId: '',
    orgId: DEFAULT_ORG_ID,
    showEmails: false,
  };
  for (const raw of argv) {
    if (raw.startsWith('--project=')) args.projectId = raw.slice('--project='.length).trim();
    else if (raw.startsWith('--org=')) args.orgId = raw.slice('--org='.length).trim();
    else if (raw === '--show-emails') args.showEmails = true;
  }
  return args;
}

async function main() {
  const { projectId, orgId, showEmails } = parseCliArgs(process.argv.slice(2));
  if (!projectId) {
    console.error('Usage: node scripts/reconcile-auth-users.mjs --project=karavali-feild-route [--show-emails]');
    process.exit(1);
  }
  if (FORBIDDEN_PROJECTS.has(projectId)) {
    console.error(`FORBIDDEN_PROJECT_BLOCKED: Refusing to inspect "${projectId}".`);
    process.exit(1);
  }

  const adc = detectAdcCredentials();
  if (!adc.available) {
    console.error('NO_ADC_CREDENTIALS: Run `gcloud auth application-default login` in Google Cloud Shell first.');
    process.exit(2);
  }

  const app = initializeApp(
    {
      credential: applicationDefault(),
      projectId,
    },
    `reconcile-readonly-${Date.now()}`,
  );

  try {
    const auth = getAuth(app);
    const db = getFirestore(app);

    const authUsers = [];
    let pageToken;
    do {
      const page = await auth.listUsers(1000, pageToken);
      authUsers.push(...page.users);
      pageToken = page.pageToken;
    } while (pageToken);

    const [usersSnap, adminsSnap] = await Promise.all([
      db.collection('users').limit(1000).get(),
      db.collection('admins').limit(500).get(),
    ]);

    const userMap = new Map(usersSnap.docs.map((d) => [d.id, d.data()]));
    const adminMap = new Map(adminsSnap.docs.map((d) => [d.id, d.data()]));

    const report = authUsers.map((u) =>
      classifyReconciliationEntry({
        authUser: u,
        userDoc: userMap.get(u.uid) ?? null,
        adminDoc: adminMap.get(u.uid) ?? null,
        expectedOrgId: orgId,
      }),
    );

    const summary = report.reduce((acc, row) => {
      acc[row.status] = (acc[row.status] || 0) + 1;
      return acc;
    }, {});

    console.log(
      JSON.stringify(
        {
          mode: 'READ_ONLY_DRY_RUN',
          projectId,
          expectedOrgId: orgId,
          firebaseAuthUserCount: authUsers.length,
          firestoreUsersCount: usersSnap.size,
          firestoreAdminsCount: adminsSnap.size,
          summary,
          accounts: report.map((r) => ({
            uidPrefix: `${r.uid.slice(0, 10)}...`,
            email: showEmails ? r.email : maskEmailForSafeReport(r.email),
            status: r.status,
            role: r.role,
            organizationId: r.organizationId,
            claimRole: r.claimRole,
            hasAdminDoc: r.hasAdminDoc,
            recommendation: r.recommendation,
          })),
        },
        null,
        2,
      ),
    );
  } finally {
    await deleteApp(app);
  }
}

const isDirectEntry =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === `file://${process.argv[1]}`;

if (isDirectEntry) {
  main().catch((err) => {
    console.error('Reconciliation failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
