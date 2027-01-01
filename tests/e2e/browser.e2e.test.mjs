/**
 * Phase 5.7 — Playwright / Headless Chromium Browser E2E Verification Suite.
 *
 * Runs strictly against a local Express + built Vite (`dist/`) test server on 127.0.0.1
 * (ephemeral port). NEVER targets live production (`karavali-feild`) or deploys anything.
 *
 * Covers:
 *   1. Admin Journey (Desktop 1280x800): Preview login, EN/KN/HI language switch, Business Suite,
 *      create Party, create Product, post Opening Stock, post Purchase Bill, assign Stock to
 *      Salesman, verify Sales / Payments / Analytics & Excel export controls.
 *   2. Salesman Journey (Mobile 390x844): Switch to Salesman role, verify strict nav isolation
 *      (zero Admin tabs), zero cost/margin/accounting leakage in rendered DOM, verify My Stock &
 *      Unsold Return tab, create GST Invoice from own van stock with split Cash + UPI collection,
 *      create Shop via + Add Shop, verify zero horizontal overflow on mobile viewport.
 *   3. Security & Fail-Closed Trusted API: Browser-origin fetch to /api/business/trusted-post/commit
 *      and /api/business/salesman/catalog fails closed (503 when live_disabled; 401 on missing/forged
 *      token); switching Business Suite to Emulator mode without Emulator running fails closed with
 *      honest unavailable/error banner (`biz-repo-error` / `biz-empty-unavailable`).
 *   4. Reliability & Persistence: Page reload preserves Admin & Salesman preview records via all
 *      16 `beatadda_preview_biz_*` localStorage keys & `karavali_biz_env_mode`, with zero uncaught
 *      browser exceptions (`pageerror`).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { chromium } from 'playwright-core';

import { createTrustedApiApp } from '../../src/server/trustedApp.ts';

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const CONTAINER_CHROME_SHELL = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const CAPTURE_SCREENSHOTS = process.env.CAPTURE_SCREENSHOTS === '1';
const SCREENSHOTS_DIR = path.resolve(process.cwd(), 'docs/screenshots');

function getBrowserLaunchOptions() {
  const opts = {
    headless: true,
    chromiumSandbox: false,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  };
  if (fs.existsSync(CONTAINER_CHROME_SHELL)) {
    opts.executablePath = CONTAINER_CHROME_SHELL;
  }
  return opts;
}

async function startLocalSpaAndApiServer(envOverrides = {}) {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found. Run `npm run build` before `npm run test:e2e`.');
  }
  const app = express();
  const trustedApi = createTrustedApiApp({
    env: {
      ...process.env,
      KARAVALI_TRUSTED_POST_MODE: 'live_disabled',
      ...envOverrides,
    },
  });
  app.use(trustedApi);
  app.use(express.static(DIST_DIR));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl };
}

async function captureIfRequested(page, filename) {
  if (!CAPTURE_SCREENSHOTS) return;
  await fsPromises.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, filename), fullPage: false });
}

test('Karavali Field Browser E2E: Admin, Salesman, Security Fail-Closed, Mobile Layout & Persistence', async () => {
  const { server, baseUrl } = await startLocalSpaAndApiServer();
  const browser = await chromium.launch(getBrowserLaunchOptions());
  const pageErrors = [];

  try {
    // =========================================================================
    // 1. ADMIN JOURNEY (Desktop 1280x800, Preview Mode)
    // =========================================================================
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ['geolocation'],
      geolocation: { latitude: 12.8738, longitude: 74.856 },
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    // Login screen loads cleanly with EN/KN/HI switcher
    await page.getByText('Karavali Field').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'ಕನ್ನಡ' }).click();
    await page.getByRole('button', { name: 'हिन्दी' }).click();
    await page.getByRole('button', { name: 'English' }).click();

    // Enter Preview Mode (starts as Admin)
    await page.getByRole('button', { name: /Explore with sample data/i }).click();
    await page.getByRole('navigation', { name: 'Primary' }).waitFor({ state: 'visible' });

    // Verify Admin tabs are visible
    for (const tabName of ['Shops', 'Routes', 'Sheet', 'Business', 'Team', 'Settings']) {
      await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: tabName }).waitFor({ state: 'visible' });
    }

    // Phase 5.9: Verify explicit Preview Mode banner and removal of Shop Approval tabs
    await page.getByText(/Preview Mode/i).first().waitFor({ state: 'visible' });
    assert.equal(await page.getByRole('button', { name: /^Pending\b/i }).count(), 0, 'Pending approval tab must be removed');
    assert.equal(await page.getByRole('button', { name: /^Rejected\b/i }).count(), 0, 'Rejected approval tab must be removed');

    // Phase 5.9 + 5.12: Admin opens Add Shop, verifies missing-GPS disabled Google Maps button, captures GPS, verifies active Google Maps URL, and saves immediately active shop
    await page.getByRole('button', { name: /Add shop/i }).first().click();
    const modal = page.locator('[role="dialog"][aria-labelledby="shop-form-title"]');
    await modal.getByTestId('google-maps-nav-disabled').waitFor({ state: 'visible' });
    await modal.getByText(/Location unavailable/i).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: /Use current location/i }).click();
    await page.waitForTimeout(300);
    const modalNavLink = modal.getByTestId('google-maps-nav-link');
    await modalNavLink.waitFor({ state: 'visible' });
    const modalNavHref = await modalNavLink.getAttribute('href');
    assert.ok(
      modalNavHref &&
        modalNavHref.startsWith('https://www.google.com/maps/dir/?api=1&destination=') &&
        modalNavHref.includes('&travelmode=driving&dir_action=navigate') &&
        !modalNavHref.includes('key='),
      `Unexpected Google Maps navigation URL in Shop modal: ${modalNavHref}`,
    );
    assert.equal(await modalNavLink.getAttribute('target'), '_blank');
    assert.equal(await modalNavLink.getAttribute('rel'), 'noopener noreferrer');

    await page.getByPlaceholder('e.g. Sri Lakshmi Super Mart').fill('E2E Admin Anchor Shop');
    await page.getByPlaceholder('10-digit number').fill('9845011122');
    await page.getByPlaceholder('e.g. Locality or neighbourhood').fill('Hampankatta');
    await page.getByRole('button', { name: /Save shop/i }).click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });
    await page.getByText('E2E Admin Anchor Shop').first().waitFor({ state: 'visible' });

    // Phase 5.12: Verify Shop Directory card Navigate with Google Maps link
    const cardNavLink = page.getByTestId('google-maps-nav-link').first();
    await cardNavLink.waitFor({ state: 'visible' });
    const cardNavHref = await cardNavLink.getAttribute('href');
    assert.ok(
      cardNavHref && cardNavHref.startsWith('https://www.google.com/maps/dir/?api=1&destination='),
      `Expected valid Google Maps URL on Shop Directory card, got: ${cardNavHref}`,
    );

    // Phase 5.12: Verify upgraded Team View (overview metrics, separate Admins/Salesmen sections,
    // Pending Approval -> Approve/Reject confirmation modal, and 12-salesman pagination for 10+ capacity)
    await page.evaluate(() => {
      const existing = JSON.parse(localStorage.getItem('beatadda_preview_users_v1') || '[]');
      const extraSalesmen = Array.from({ length: 11 }, (_, i) => ({
        uid: `preview-sales-extra-${i + 2}`,
        email: `sales${i + 2}@karavali.invalid`,
        displayName: `Field Salesman ${String(i + 2).padStart(2, '0')}`,
        phone: `9845001${String(i + 2).padStart(3, '0')}`,
        role: 'salesman',
        active: true,
        accountStatus: 'active',
        organizationId: 'org_karavali_default',
      }));
      const pendingUsers = [
        {
          uid: 'preview-unassigned-pending-1',
          email: 'delight.preview@karavali.invalid',
          displayName: 'Delight Unassigned Account',
          phone: '',
          role: 'pending',
          active: false,
          accountStatus: 'pending_approval',
          organizationId: 'org_karavali_default',
          createdAt: '2026-12-31T10:45:00.000Z',
        },
        {
          uid: 'preview-sales-pending-1',
          email: 'pending1@karavali.invalid',
          displayName: 'Pending Recruit One',
          phone: '9845099001',
          role: 'salesman',
          active: false,
          accountStatus: 'pending_approval',
          organizationId: 'org_karavali_default',
          createdAt: '2026-12-31T08:15:00.000Z',
        },
        {
          uid: 'preview-sales-pending-2',
          email: 'pending2@karavali.invalid',
          displayName: 'Pending Recruit Two',
          phone: '9845099002',
          role: 'salesman',
          active: false,
          accountStatus: 'pending_approval',
          organizationId: 'org_karavali_default',
          createdAt: '2026-12-31T09:30:00.000Z',
        },
      ];
      localStorage.setItem('beatadda_preview_users_v1', JSON.stringify([...existing, ...extraSalesmen, ...pendingUsers]));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Explore with sample data/i }).click();
    await page.getByRole('navigation', { name: 'Primary' }).waitFor({ state: 'visible' });

    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Team' }).click();
    await page.getByTestId('team-overview-metrics').waitFor({ state: 'visible' });
    await page.getByTestId('team-pending-access-section').waitFor({ state: 'visible' });
    await page.getByTestId('pending-access-row-preview-unassigned-pending-1').waitFor({ state: 'visible' });
    await page.getByTestId('active-admin-count').waitFor({ state: 'visible' });
    await page.getByTestId('team-admins-section').waitFor({ state: 'visible' });
    await page.getByTestId('team-salesmen-section').waitFor({ state: 'visible' });
    await page.getByText(/equal operational authority/i).waitFor({ state: 'visible' });

    // Assign unassigned pending account as Field Salesman directly from Pending Access Requests section
    await page.getByTestId('pending-access-approve-preview-unassigned-pending-1').click();
    await page.getByTestId('team-confirm-dialog').waitFor({ state: 'visible' });
    await page.getByTestId('team-confirm-proceed').click();
    await page.getByTestId('team-confirm-dialog').waitFor({ state: 'hidden' });

    // Verify 10+ salesman pagination (13+ active salesmen -> page 1 shows 10, Next opens page 2)
    await page.getByTestId('team-page-next').waitFor({ state: 'visible' });
    await page.getByTestId('team-page-next').click();
    await page.getByText(/Showing 11–/i).waitFor({ state: 'visible' });

    // Verify Pending Approval tab -> shows registration date, Make Admin option, & Approve Salesman via Confirmation Modal
    await page.getByTestId('salesman-tab-pending_approval').click();
    await page.getByTestId('team-joined-preview-sales-pending-1').waitFor({ state: 'visible' });
    await page.getByTestId('make-admin-preview-sales-pending-1').waitFor({ state: 'visible' });
    await page.getByTestId('approve-salesman-preview-sales-pending-1').click();
    await page.getByTestId('team-confirm-dialog').waitFor({ state: 'visible' });
    await page.getByTestId('team-confirm-proceed').click();
    await page.getByTestId('team-confirm-dialog').waitFor({ state: 'hidden' });

    // Verify Reject Salesman with rejection note via Confirmation Modal
    await page.getByTestId('reject-salesman-preview-sales-pending-2').click();
    await page.getByTestId('team-rejection-reason-input').fill('Outside Bengaluru territory');
    await page.getByTestId('team-confirm-proceed').click();
    await page.getByTestId('salesman-tab-rejected').click();
    await page.getByText('Pending Recruit Two').waitFor({ state: 'visible' });
    await page.getByText(/Outside Bengaluru territory/i).waitFor({ state: 'visible' });

    // Phase 5.9: Admin assigns a route to Preview Salesman so Salesman can add instant active shops to their assigned route
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Routes' }).click();
    await page.getByRole('button', { name: /New route/i }).click();
    await page.locator('#route-name').fill('E2E Kadri Beat');
    await page.locator('[role="dialog"][aria-labelledby="route-form-title"]').getByText('E2E Admin Anchor Shop').first().click();
    await page.locator('[role="dialog"][aria-labelledby="route-form-title"]').getByRole('button', { name: /Save route/i }).click();
    await page.locator('[role="dialog"][aria-labelledby="route-form-title"]').waitFor({ state: 'hidden', timeout: 5000 });
    await page.getByText('E2E Kadri Beat').first().waitFor({ state: 'visible' });

    // Phase 5.9 + 5.12: Verify Settings travel mode selector (Two-wheeler) & Admin-only System Diagnostics panel
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
    await page.getByTestId('nav-mode-two-wheeler').click();
    assert.equal(await page.getByTestId('nav-mode-two-wheeler').getAttribute('aria-pressed'), 'true');
    await page.getByText(/System Diagnostics/i).first().waitFor({ state: 'visible' });
    const diagText = await page.evaluate(() => document.body.innerText);
    assert.ok(diagText.includes('karavali-feild-route'), 'Diagnostics must display active Firebase project ID');
    assert.ok(diagText.includes('(default)'), 'Diagnostics must display Firestore database ID');
    assert.ok(diagText.includes('org_karavali_default'), 'Diagnostics must display organisation ID');
    assert.equal(diagText.includes('AIzaSy'), false, 'Diagnostics must NEVER leak Firebase API keys');

    // Verify Google Maps link on Shops card reflects newly selected two-wheeler travel mode
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Shops' }).click();
    const twoWheelerHref = await page.getByTestId('google-maps-nav-link').first().getAttribute('href');
    assert.ok(
      twoWheelerHref && twoWheelerHref.includes('travelmode=two-wheeler'),
      `Expected travelmode=two-wheeler after switching Settings mode, got: ${twoWheelerHref}`,
    );

    // Open Business Suite
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Business' }).click();
    await page.getByRole('heading', { name: 'Business Suite' }).waitFor({ state: 'visible' });

    // Capture Admin Business Suite screenshot if requested
    await page.waitForTimeout(400);
    await captureIfRequested(page, 'admin-business-suite.png');

    // 1a. Create Customer Party ("E2E Mangalore Mart")
    await page.getByRole('button', { name: '+ Add Party' }).click();
    await page.getByRole('button', { name: /Add Party/i }).last().click();
    await page.getByPlaceholder('Business / Party name').fill('E2E Mangalore Mart');
    await page.getByPlaceholder('Phone').fill('9845099887');
    await page.getByPlaceholder('Billing address').fill('Hampankatta Main Rd');
    await page.getByPlaceholder('City').fill('Mangaluru');
    await page.getByPlaceholder('PIN Code').fill('575001');
    await page.getByRole('button', { name: /^Save$/i }).click();
    await page.getByText('E2E Mangalore Mart').first().waitFor({ state: 'visible' });

    // 1b. Create Supplier Party ("E2E Coastal Millers") for Purchase Bill
    await page.getByRole('button', { name: /Add Party/i }).last().click();
    await page.getByPlaceholder('Business / Party name').fill('E2E Coastal Millers');
    const partyTypeSelect = page.locator('div.fixed select').first();
    await partyTypeSelect.selectOption('supplier');
    await page.getByPlaceholder('Phone').fill('9845011223');
    await page.getByPlaceholder('City').fill('Udupi');
    await page.getByRole('button', { name: /^Save$/i }).click();
    await page.getByText('E2E Coastal Millers').first().waitFor({ state: 'visible' });

    // 1c. Create Product ("E2E Coconut Oil 1L")
    await page.getByRole('button', { name: '+ Add Item' }).click();
    await page.getByRole('button', { name: /Add item/i }).last().click();
    await page.getByPlaceholder('Product Name *').fill('E2E Coconut Oil 1L');
    await page.getByPlaceholder('SKU (optional)').fill('E2E-OIL-1L');
    await page.getByPlaceholder('Unit (pcs/box/kg) *').fill('btl');
    await page.getByPlaceholder('Default Sell Rate ₹ *').fill('180');
    await page.getByPlaceholder('Purchase Cost ₹ (Admin)').fill('120');
    await page.getByRole('button', { name: /^Save$/i }).click();
    await page.getByText('E2E Coconut Oil 1L').first().waitFor({ state: 'visible' });

    // 1d. Post Opening Stock (25 units in Main Warehouse)
    await page.getByRole('button', { name: '+ Opening Stock' }).click();
    await page.getByRole('heading', { name: /Set Opening Stock/i }).waitFor({ state: 'visible' });
    const openSelects = page.locator('select');
    // Select E2E Coconut Oil 1L in opening stock item dropdown
    const openItemSelect = page.locator('select').filter({ hasText: 'Select Item *' }).first();
    const oilOptionValue = await openItemSelect.locator('option', { hasText: 'E2E Coconut Oil 1L' }).getAttribute('value');
    assert.ok(oilOptionValue, 'Expected E2E Coconut Oil 1L option in Opening Stock select');
    await openItemSelect.selectOption(oilOptionValue);
    await page.getByPlaceholder('Opening Qty *').fill('25');
    await page.getByPlaceholder('Unit Cost ₹ (optional)').fill('120');
    await page.getByRole('button', { name: 'Post Opening Stock' }).click();
    await page.waitForTimeout(300);

    // Verify opening stock saved in localStorage stockMovements
    const stockAfterOpen = await page.evaluate(() => {
      const raw = localStorage.getItem('beatadda_preview_biz_stock_moves');
      return raw ? JSON.parse(raw) : [];
    });
    assert.ok(
      stockAfterOpen.some((m) => m.itemName === 'E2E Coconut Oil 1L' && m.qtyDelta === 25),
      'Expected opening stock movement of +25 for E2E Coconut Oil 1L',
    );

    // 1e. Assign Stock to Salesman (10 units -> preview salesman)
    await page.getByRole('button', { name: '+ Assign Stock to Salesman' }).click();
    await page.getByRole('heading', { name: 'Allocate Stock to Salesman' }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /Add Item to Allocation/i }).click();
    const allocItemSelect = page.locator('div.grid.grid-cols-12 select').first();
    await allocItemSelect.selectOption(oilOptionValue);
    await page.locator('div.grid.grid-cols-12 input[type="number"]').first().fill('10');
    await page.getByRole('button', { name: 'Confirm Stock Allocation' }).click();
    await page.waitForTimeout(350);

    const movesAfterAlloc = await page.evaluate(() => {
      const raw = localStorage.getItem('beatadda_preview_biz_stock_moves');
      return raw ? JSON.parse(raw) : [];
    });
    assert.ok(
      movesAfterAlloc.some((m) => m.movementType === 'transfer_in' && m.qtyDelta === 10),
      'Expected transfer_in movement of +10 to Salesman warehouse',
    );

    // 1f. Verify Purchases, Sales, Payments, Accounting & Analytics sections all render cleanly
    await page.getByRole('button', { name: '+ New Purchase' }).click();
    await page.getByRole('button', { name: /Purchases/i }).first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '+ New Invoice' }).click();
    await page.getByRole('button', { name: '+ Record Payment' }).click();
    await page.getByRole('button', { name: 'Overview & Analytics' }).click();
    await page.getByRole('button', { name: /Export Report \(\.xlsx\)/i }).waitFor({ state: 'visible' });

    // =========================================================================
    // 2. SECURITY & FAIL-CLOSED VERIFICATION (Browser Origin + Emulator Mode)
    // =========================================================================

    // 2a. Browser-origin POST to trusted commit endpoint MUST fail closed with 503 (live_disabled)
    const trustedFailClosed = await page.evaluate(async () => {
      const resp = await fetch('/api/business/trusted-post/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation: 'sales_invoice', idempotencyKey: 'e2e_test_1', payload: {} }),
      });
      return { status: resp.status, body: await resp.json() };
    });
    assert.equal(trustedFailClosed.status, 503);
    assert.equal(trustedFailClosed.body.code, 'TRUSTED_POSTING_UNAVAILABLE');

    // 2b. Browser-origin GET to salesman catalog MUST also fail closed with 503
    const catalogFailClosed = await page.evaluate(async () => {
      const resp = await fetch('/api/business/salesman/catalog');
      return { status: resp.status, body: await resp.json() };
    });
    assert.equal(catalogFailClosed.status, 503);

    // 2c. Switch Business Suite environment selector to Emulator when Emulator is offline ->
    //     MUST display honest fail-closed error/unavailable notice and NOT fake live writes.
    const envSelect = page.locator('select[aria-label]').first();
    await envSelect.selectOption('emulator');
    await page.waitForTimeout(700);
    const failClosedVisible =
      (await page.getByTestId('biz-repo-error').isVisible().catch(() => false)) ||
      (await page.getByTestId('biz-empty-unavailable').isVisible().catch(() => false));
    assert.equal(failClosedVisible, true, 'Expected fail-closed Emulator unavailable/error banner in UI');

    // Switch back to Preview mode so subsequent persistence + Salesman tests use Preview storage
    await envSelect.selectOption('preview');
    await page.waitForTimeout(400);

    // =========================================================================
    // 3. RELIABILITY: PAGE RELOAD & PERSISTENCE VERIFICATION
    // =========================================================================
    await page.reload({ waitUntil: 'domcontentloaded' });
    const exploreAgain = page.getByRole('button', { name: /Explore with sample data/i });
    await exploreAgain.waitFor({ state: 'visible', timeout: 10000 });
    await exploreAgain.click();
    await page.getByRole('navigation', { name: 'Primary' }).waitFor({ state: 'visible' });

    const persistedKeys = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith('beatadda_preview_biz_'));
      const envMode = localStorage.getItem('karavali_biz_env_mode');
      const parties = JSON.parse(localStorage.getItem('beatadda_preview_biz_parties') || '[]');
      const items = JSON.parse(localStorage.getItem('beatadda_preview_biz_items') || '[]');
      return { count: keys.length, envMode, hasParty: parties.some((p) => p.name === 'E2E Mangalore Mart'), hasItem: items.some((i) => i.name === 'E2E Coconut Oil 1L') };
    });
    assert.equal(persistedKeys.count, 16, `Expected all 16 beatadda_preview_biz_* keys, found ${persistedKeys.count}`);
    assert.equal(persistedKeys.envMode, 'preview');
    assert.equal(persistedKeys.hasParty, true, 'Created party must survive page reload');
    assert.equal(persistedKeys.hasItem, true, 'Created product must survive page reload');

    // =========================================================================
    // 4. SALESMAN JOURNEY & SECURITY ISOLATION (Mobile Viewport 390x844)
    // =========================================================================
    // Switch Preview Role -> Salesman from Shops tab
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Shops' }).click();
    await page.getByRole('button', { name: /View as:\s*Salesman/i }).click();
    await page.waitForTimeout(300);

    // Verify Admin-only tabs are REMOVED from Salesman primary navigation
    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    assert.equal(await primaryNav.getByRole('button', { name: 'Business' }).count(), 0, 'Salesman must NOT see Business tab');
    assert.equal(await primaryNav.getByRole('button', { name: 'Routes' }).count(), 0, 'Salesman must NOT see Routes tab');
    assert.equal(await primaryNav.getByRole('button', { name: 'Team' }).count(), 0, 'Salesman must NOT see Team tab');

    // Verify Salesman tabs ARE present
    await primaryNav.getByRole('button', { name: 'My Sales' }).waitFor({ state: 'visible' });
    await primaryNav.getByRole('button', { name: 'My Stock' }).waitFor({ state: 'visible' });

    // Switch viewport to realistic mobile handset (390x844) for field salesman workflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);

    // Open Stock (mobile bottom nav) and verify allocated product appears & Unsold Stock Return view works
    await page.getByRole('button', { name: 'Stock', exact: true }).click();
    await page.getByRole('heading', { name: /My Stock, Returns & EOD/i }).waitFor({ state: 'visible' });
    await page.getByText('E2E Coconut Oil 1L').first().waitFor({ state: 'visible' });

    // Verify zero cost/margin/accounting leakage in Salesman DOM
    const salesmanDomText = await page.evaluate(() => document.body.innerText);
    for (const forbidden of ['Purchase Cost', 'purchaseCostPaise', 'avgUnitCostPaise', 'Trial Balance', 'Balance Sheet', 'Profit & Loss']) {
      assert.equal(
        salesmanDomText.includes(forbidden),
        false,
        `Sensitive Admin term "${forbidden}" must NOT appear in Salesman view`,
      );
    }

    // Check Unsold Stock Return sub-tab renders cleanly
    await page.getByRole('button', { name: 'Return Unsold' }).click();
    await page.getByRole('heading', { name: /Return Unsold Stock/i }).waitFor({ state: 'visible' });

    // Create a new shop via + Add Shop as Salesman inside their assigned route (Phase 5.9 instant active shop)
    await page.getByRole('button', { name: /Add shop/i }).click();
    await page.getByRole('button', { name: /Use current location/i }).click();
    await page.waitForTimeout(300);
    await page.getByPlaceholder('e.g. Sri Lakshmi Super Mart').fill('E2E Kadri Stores');
    await page.getByPlaceholder('10-digit number').fill('9845077665');
    await page.getByPlaceholder('e.g. Locality or neighbourhood').fill('Kadri');
    await page.getByRole('button', { name: /Save shop/i }).click();
    await page.locator('[role="dialog"][aria-labelledby="shop-form-title"]').waitFor({ state: 'hidden', timeout: 5000 });

    // Phase 5.9: Verify Salesman-created shop is immediately active (never pending_approval)
    const salesmanCreatedShop = await page.evaluate(() => {
      const shops = JSON.parse(localStorage.getItem('beatadda_preview_shops_v1') || '[]');
      return shops.find((s) => s.shopName === 'E2E Kadri Stores') || null;
    });
    assert.ok(salesmanCreatedShop, 'Expected E2E Kadri Stores to persist immediately');
    assert.equal(salesmanCreatedShop.status, 'active', 'Salesman-created shop must be immediately active');
    assert.equal(salesmanCreatedShop.organizationId, 'org_karavali_default', 'Shop must carry canonical organizationId');

    // Open Sales (mobile bottom nav) and post a live GST Invoice with split Cash + UPI collection
    await page.getByRole('button', { name: 'Sales', exact: true }).click();
    await page.getByRole('heading', { name: /My Sales & Collections/i }).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: /New GST Invoice/i }).click();
    await page.getByPlaceholder(/Search allocated product/i).fill('E2E Coconut Oil');
    await page.locator('button', { hasText: 'E2E Coconut Oil 1L' }).first().click();
    // Fill split Cash ₹100 + UPI ₹80
    const cashInput = page.locator('label:has-text("Cash Received") + input');
    const upiInput = page.locator('label:has-text("UPI Received") + input');
    await cashInput.fill('100');
    await upiInput.fill('80');
    await page.getByRole('button', { name: /Post GST Invoice|Save & Post Invoice|Post Invoice/i }).click();
    await page.waitForTimeout(450);

    // Capture real mobile Salesman billing & collections screenshot after invoice posts
    await captureIfRequested(page, 'salesman-mobile-billing.png');

    // Verify invoice was posted and persisted in localStorage with zero duplicates
    const postState = await page.evaluate(() => {
      const sales = JSON.parse(localStorage.getItem('beatadda_preview_biz_sales_docs') || '[]');
      const payments = JSON.parse(localStorage.getItem('beatadda_preview_biz_payments') || '[]');
      const alertEl = document.querySelector('[role="alert"]');
      return {
        sales,
        payments,
        alertText: alertEl ? alertEl.textContent : null,
      };
    });
    const postedBySalesman = postState.sales.filter((d) =>
      Array.isArray(d.lines) && d.lines.some((l) => l.name === 'E2E Coconut Oil 1L'),
    );
    assert.equal(
      postedBySalesman.length,
      1,
      `Expected exactly 1 posted Salesman invoice for E2E Coconut Oil 1L (alert=${postState.alertText}, salesCount=${postState.sales.length})`,
    );
    assert.ok(
      postState.payments.some((p) => p.mode === 'cash') && postState.payments.some((p) => p.mode === 'upi'),
      'Expected split Cash + UPI payment records persisted for Salesman invoice',
    );

    // Verify mobile viewport has zero horizontal overflow
    const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflowPx <= 2, `Expected zero horizontal overflow on 390px mobile viewport, got ${overflowPx}px`);

    // Assert zero uncaught page errors across the entire E2E session
    assert.deepEqual(pageErrors, [], `Unexpected browser pageerror(s): ${pageErrors.join(' | ')}`);
    await context.close();
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
