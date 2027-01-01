// Expanded browser E2E specs covering:
// 1. Employee RBAC (no cost column in #products, no access to #system)
// 2. Credit sale + refund flow (#pos -> #sales)
// 3. Public storefront (/store) order submission and order tracking (/track)
// Runs in GitHub Actions (Chromium) or locally: npx playwright test test/e2e/store-rbac.spec.mjs
import { test, expect } from '@playwright/test';

const OWNER_PASS = process.env.E2E_OWNER_PASS || 'Playwright-Strong-Pass-2026';
const EMP_NAME = 'كاشير اختبار';
const EMP_PIN = '5678';
const PROD_NAME = 'زيت زيتون E2E';
const PROD_SKU = 'PW-OIL-1';
const PROD_BARCODE = '6228880000222';
const CUST_NAME = 'عميل آجل E2E';

async function ensureSetupAndOwnerSession(request) {
  const sessionRes = await request.get('/api/session');
  const session = await sessionRes.json();
  if (session.needsSetup) {
    const setupRes = await request.post('/api/setup', {
      data: {
        businessName: 'متجر اختبار Playwright',
        businessType: 'supermarket',
        password: OWNER_PASS,
        lang: 'ar',
        ...(process.env.SETUP_TOKEN ? { setupToken: process.env.SETUP_TOKEN } : {}),
      },
    });
    expect(setupRes.ok()).toBeTruthy();
  }
  const loginRes = await request.post('/api/login', {
    data: { username: 'owner', password: OWNER_PASS },
  });
  expect(loginRes.ok()).toBeTruthy();

  // Seed deterministic product and customer if absent
  const prodsRes = await request.get('/api/products?q=' + encodeURIComponent(PROD_NAME));
  const prodsData = await prodsRes.json();
  let product = (prodsData.products || []).find((p) => p.barcode === PROD_BARCODE);
  if (!product) {
    const cr = await request.post('/api/products', {
      data: {
        name: PROD_NAME,
        sku: PROD_SKU,
        barcode: PROD_BARCODE,
        price: 120,
        cost: 80,
        stock: 50,
        public: true,
      },
    });
    expect(cr.ok()).toBeTruthy();
    product = (await cr.json()).product;
  }

  const usersRes = await request.get('/api/users');
  const usersData = await usersRes.json();
  const existingEmp = (usersData.users || []).find((u) => u.name === EMP_NAME && u.active !== false);
  if (!existingEmp) {
    const eu = await request.post('/api/users', {
      data: { name: EMP_NAME, role: 'cashier', pin: EMP_PIN },
    });
    expect(eu.ok()).toBeTruthy();
  }

  const partiesRes = await request.get('/api/erp/parties?type=customer');
  let customer = null;
  if (partiesRes.ok()) {
    const pJson = await partiesRes.json();
    customer = (pJson.parties || []).find((x) => x.name === CUST_NAME);
  }
  if (!customer) {
    const pc = await request.post('/api/erp/parties', {
      data: { name: CUST_NAME, type: 'customer', phone: '01099887766', creditLimit: 5000 },
    });
    expect(pc.ok()).toBeTruthy();
    customer = (await pc.json()).party;
  }

  return { product, customer };
}

test('employee cashier login enforces RBAC on products and blocks owner routes', async ({ page, request }) => {
  await ensureSetupAndOwnerSession(request);

  await page.goto('/');
  await page.locator('#un').fill(EMP_NAME);
  await page.locator('#pw').fill(EMP_PIN);
  await page.locator('#f button[type="submit"]').click();
  await page.locator('a[href="#pos"]').first().waitFor();
  await page.goto('/#pos');
  await page.waitForSelector('#sc');

  // Navigate to products and verify cost column is hidden from cashier
  await page.goto('/#products');
  await page.waitForSelector('table');
  const headers = await page.locator('table thead th').allTextContents();
  expect(headers.join(' ')).not.toContain('التكلفة');
  expect(headers.join(' ')).not.toContain('هامش');

  // Verify owner-only routes are rejected by API even when authenticated as cashier
  const sysRes = await page.request.get('/api/ops/health');
  expect(sysRes.status()).toBe(403);
  const sessRes = await page.request.get('/api/sessions');
  expect(sessRes.status()).toBe(403);
});

test('owner can record a credit sale and refund it from sales history', async ({ page, request }) => {
  const { product, customer } = await ensureSetupAndOwnerSession(request);

  const saleRes = await request.post('/api/sales', {
    data: {
      items: [{ productId: product.id, qty: 1 }],
      method: 'credit',
      partyId: customer.id,
      customer: customer.name,
      paid: 0,
    },
  });
  expect(saleRes.ok()).toBeTruthy();
  const { sale } = await saleRes.json();
  expect(sale.method).toBe('credit');

  // Open UI as owner and refund the sale via the confirmation modal
  await page.goto('/');
  await page.locator('#un').fill('owner');
  await page.locator('#pw').fill(OWNER_PASS);
  await page.locator('#f button[type="submit"]').click();
  await page.locator('a[href="#pos"]').first().waitFor();
  await page.goto('/#pos');
  await page.waitForSelector('#sc');

  await page.goto('/#sales');
  const refundBtn = page.locator(`button[data-rf="${sale.no}"]`);
  await expect(refundBtn).toBeVisible();
  await refundBtn.click();

  await page.locator('#cfOk').click();
  await page.locator('#prIn').fill('إرجاع منتج معيب للاختبار');
  await page.locator('#prOk').click();
  await expect(page.locator(`button[data-rf="${sale.no}"]`)).toHaveCount(0);
  await expect(page.locator('tr', { has: page.getByRole('cell', { name: String(sale.no), exact: true }) })).toContainText('اترجعت');
});

test('public storefront /store accepts an order and /track displays its status', async ({ page, request }) => {
  await ensureSetupAndOwnerSession(request);

  await page.goto('/store');
  await page.locator('#q').fill(PROD_NAME);
  const addBtn = page.locator('[data-add-prod]').first();
  await expect(addBtn).toBeVisible();
  await addBtn.click();

  await page.locator('#openCartBtn').click();
  await page.locator('#custName').fill('عميل متجر E2E');
  await page.locator('#custPhone').fill('01012345678');
  await page.locator('#submitOrderBtn').click();

  const confirmModal = page.locator('#confirmModal');
  await expect(confirmModal).toBeVisible();
  const trackHref = await page.locator('#confTrackLink').getAttribute('href');
  expect(trackHref).toBeTruthy();

  await page.goto(trackHref);
  await expect(page.locator('#ordStatusLabel')).toBeVisible();
  await expect(page.locator('#ordCode')).not.toHaveText('—');
});
