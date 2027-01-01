import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  provisionOrganizationUser,
  type AdminAuthProvisioner,
  type FirebaseAuthUserRecord,
} from '../server/adminProvisioningService.ts';
import type { KaravaliActor } from '../server/authMiddleware.ts';
import type { ServerDataReader } from '../server/firebaseAdmin.ts';

function createParityStore(initial: Record<string, Record<string, Record<string, unknown>>>) {
  const cols = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map<string, Record<string, unknown>>();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, { ...data });
    }
    cols.set(col, map);
  }
  const reader: ServerDataReader = {
    async getDoc<T>(col: string, id: string): Promise<T | null> {
      const hit = cols.get(col)?.get(id);
      return hit ? ({ ...hit } as T) : null;
    },
    async listCollection<T>(col: string): Promise<T[]> {
      return Array.from(cols.get(col)?.values() ?? []).map((d) => ({ ...d }) as T);
    },
    async setDoc<T = Record<string, unknown>>(col: string, id: string, data: T) {
      if (!cols.has(col)) cols.set(col, new Map());
      cols.get(col)!.set(id, { ...(data as Record<string, unknown>) });
    },
    async deleteDoc(col: string, id: string) {
      cols.get(col)?.delete(id);
    },
  };
  return { cols, reader };
}

function createAuthProvisioner(users: FirebaseAuthUserRecord[]) {
  const byUid = new Map<string, FirebaseAuthUserRecord>(
    users.map((u) => [u.uid, { ...u, customClaims: { ...(u.customClaims ?? {}) } }]),
  );
  const provisioner: AdminAuthProvisioner = {
    async getUser(uid: string) {
      const hit = byUid.get(uid);
      if (!hit) throw new Error('NOT_FOUND');
      return { ...hit, customClaims: { ...(hit.customClaims ?? {}) } };
    },
    async getUserByEmail(email: string) {
      const hit = Array.from(byUid.values()).find(
        (u) => (u.email || '').toLowerCase() === email.toLowerCase(),
      );
      if (!hit) throw new Error('NOT_FOUND');
      return { ...hit, customClaims: { ...(hit.customClaims ?? {}) } };
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown> | null) {
      const hit = byUid.get(uid);
      if (!hit) throw new Error('NOT_FOUND');
      hit.customClaims = claims ? { ...claims } : {};
    },
  };
  return { byUid, provisioner };
}

test('Phase 5.12 Multi-Admin Parity: Admin B has identical provisioning power to Admin A, preserves custom claims & profile fields, and logs audit trail', async () => {
  const { cols, reader } = createParityStore({
    users: {
      'admin-a': {
        uid: 'admin-a',
        email: 'admina@karavali.invalid',
        displayName: 'Admin A',
        role: 'admin',
        active: true,
        organizationId: 'org_karavali_default',
      },
      'admin-b': {
        uid: 'admin-b',
        email: 'adminb@karavali.invalid',
        displayName: 'Admin B',
        role: 'admin',
        active: true,
        organizationId: 'org_karavali_default',
      },
      'sales-1': {
        uid: 'sales-1',
        email: 'sales1@karavali.invalid',
        displayName: 'Salesman One',
        phone: '9845012345',
        role: 'salesman',
        active: true,
        organizationId: 'org_karavali_default',
        preferredLanguage: 'kn',
      },
    },
    admins: {
      'admin-a': { uid: 'admin-a', email: 'admina@karavali.invalid', active: true, organizationId: 'org_karavali_default' },
      'admin-b': { uid: 'admin-b', email: 'adminb@karavali.invalid', active: true, organizationId: 'org_karavali_default' },
    },
  });

  const { byUid, provisioner } = createAuthProvisioner([
    { uid: 'admin-a', email: 'admina@karavali.invalid', customClaims: { role: 'admin', organizationId: 'org_karavali_default' } },
    { uid: 'admin-b', email: 'adminb@karavali.invalid', customClaims: { role: 'admin', organizationId: 'org_karavali_default' } },
    { uid: 'sales-1', email: 'sales1@karavali.invalid', customClaims: { department: 'udupi_north' } },
  ]);

  const adminBActor: KaravaliActor = {
    uid: 'admin-b',
    email: 'adminb@karavali.invalid',
    displayName: 'Admin B',
    role: 'admin',
    organizationId: 'org_karavali_default',
    active: true,
  };

  // Admin B promotes sales-1 to Admin -> succeeds identically to Admin A
  const promoted = await provisionOrganizationUser({
    actor: adminBActor,
    authProvisioner: provisioner,
    dataReader: reader,
    payload: { targetUid: 'sales-1', role: 'admin', active: true },
    nowMs: 1735600000000,
  });
  assert.equal(promoted.role, 'admin');
  assert.equal(promoted.adminRecordActive, true);
  assert.equal(byUid.get('sales-1')?.customClaims?.department, 'udupi_north', 'Unrelated custom claims must be preserved');
  assert.equal(byUid.get('sales-1')?.customClaims?.role, 'admin');
  assert.equal(cols.get('users')?.get('sales-1')?.preferredLanguage, 'kn', 'Unrelated user profile fields must be preserved');

  // Verify audit log written
  const auditDoc = cols.get('businessAuditLogs')?.get('team_provision_sales-1_1735600000000');
  assert.ok(auditDoc, 'Expected audit log entry for role promotion');
  assert.equal(auditDoc.actorUid, 'admin-b');
  assert.equal(auditDoc.previousRole, 'salesman');
  assert.equal(auditDoc.nextRole, 'admin');

  // Admin B can also demote Admin A while Admin B and sales-1 remain active Admins (no owner-tier lock)
  await provisionOrganizationUser({
    actor: adminBActor,
    authProvisioner: provisioner,
    dataReader: reader,
    payload: { targetUid: 'admin-a', role: 'salesman', active: true },
    nowMs: 1735600001000,
  });
  assert.equal(cols.get('users')?.get('admin-a')?.role, 'salesman');
  assert.equal(cols.get('admins')?.has('admin-a'), false);
});

test('Phase 5.12 Anti-Lockout: blocks demoting or deactivating the last active Admin with HTTP 409 LAST_ADMIN_LOCKOUT_BLOCKED', async () => {
  const { reader } = createParityStore({
    users: {
      'sole-admin': {
        uid: 'sole-admin',
        email: 'sole@karavali.invalid',
        displayName: 'Sole Active Admin',
        role: 'admin',
        active: true,
        organizationId: 'org_karavali_default',
      },
      'inactive-admin': {
        uid: 'inactive-admin',
        email: 'inactive@karavali.invalid',
        displayName: 'Inactive Admin',
        role: 'admin',
        active: false,
        organizationId: 'org_karavali_default',
      },
    },
    admins: {
      'sole-admin': { uid: 'sole-admin', email: 'sole@karavali.invalid', active: true, organizationId: 'org_karavali_default' },
    },
  });

  const { provisioner } = createAuthProvisioner([
    { uid: 'sole-admin', email: 'sole@karavali.invalid', customClaims: { role: 'admin', organizationId: 'org_karavali_default' } },
  ]);

  // Simulate another verified ops actor whose users doc is not an active org admin attempting to revoke sole-admin
  const opsActor: KaravaliActor = {
    uid: 'ops-actor',
    email: 'ops@karavali.invalid',
    displayName: 'Ops Actor',
    role: 'admin',
    organizationId: 'org_karavali_default',
    active: true,
  };

  await assert.rejects(
    () =>
      provisionOrganizationUser({
        actor: opsActor,
        authProvisioner: provisioner,
        dataReader: reader,
        payload: { targetUid: 'sole-admin', role: 'salesman', active: true },
      }),
    (err: unknown) =>
      (err as { status?: number; code?: string }).status === 409 &&
      (err as { code?: string }).code === 'LAST_ADMIN_LOCKOUT_BLOCKED',
  );

  await assert.rejects(
    () =>
      provisionOrganizationUser({
        actor: opsActor,
        authProvisioner: provisioner,
        dataReader: reader,
        payload: { targetUid: 'sole-admin', role: 'admin', active: false },
      }),
    (err: unknown) =>
      (err as { status?: number; code?: string }).status === 409 &&
      (err as { code?: string }).code === 'LAST_ADMIN_LOCKOUT_BLOCKED',
  );
});

test('Phase 5.12 Guardrails: zero owner-tier UI gates, zero Google Maps SDK dependencies, and live_disabled boundary preserved', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
  const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  for (const dep of Object.keys(allDeps)) {
    assert.equal(
      /googlemaps|@googlemaps|@react-google-maps/i.test(dep),
      false,
      `Forbidden paid Google Maps SDK dependency found: ${dep}`,
    );
  }
  assert.ok(allDeps['maplibre-gl'], 'MapLibre GL JS must remain the primary in-app mapping engine');

  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.match(envExample, /KARAVALI_TRUSTED_POST_MODE\s*=\s*"?live_disabled"?/);
  assert.match(envExample, /KARAVALI_EMULATOR_PROJECT_ID\s*=\s*"?demo-karavali-feild"?/);
  assert.match(envExample, /EMO_PROJECT_ID\s*=\s*"?demo-karavali-feild"?/);

  // Verify zero owner/primary-admin hierarchy gates in App.tsx or TeamView.tsx
  for (const rel of ['src/App.tsx', 'src/components/TeamView.tsx']) {
    const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.equal(/role\s*===\s*['"]owner['"]/.test(content), false, `Forbidden owner role check in ${rel}`);
    assert.equal(/\bisPrimaryAdmin\b|\bisSuperAdmin\b/.test(content), false, `Forbidden primary/super admin gate in ${rel}`);
  }
});
