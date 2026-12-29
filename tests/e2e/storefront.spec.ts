import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import sharp from 'sharp';

const origin = 'http://127.0.0.1:3217';
test.beforeEach(async ({ context, request }) => {
  await context.addCookies([{name:"tethera_locale",value:"en",url:origin}]);
  const environment = await request.get('/api/auth/environment');
  expect(environment.ok()).toBe(true);
  expect((await environment.json()).demo).toBe(true);
  expect((await request.get('/api/storefront')).status()).toBe(200);
  // Compile/check the public reviews route before the browser fans out requests.
  // This also catches HTTP-level failures that direct route unit tests cannot see.
  expect((await request.get('/api/products/ram-1/reviews')).status()).toBe(200);
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    // CDN images are synthetic fixtures; local images exercise the real optimizer.
    const imageSource = url.pathname === '/_next/image' ? url.searchParams.get('url') : url.pathname;
    if (route.request().resourceType() === 'image' && !imageSource?.startsWith('/api/uploads/') && imageSource !== '/incus-logo.png') {
      await route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1cAAAAASUVORK5CYII=', 'base64') });
    } else if (url.origin === origin) await route.continue();
    else await route.abort('blockedbyclient');
  });
});

test('real optimized images load and the storefront stays English without the retired top bar',async({page,context,request})=>{
  await context.addCookies([{name:'tethera_locale',value:'id',url:origin}]);
  const html=await(await request.get('/')).text();expect(html).toContain('lang="en"');
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  await expect(page.getByLabel('Bahasa / Language',{exact:true})).toHaveCount(0);
  await expect(page.getByText(/Delivery within Indonesia.*Prices in Rupiah/)).toHaveCount(0);
  const src='/_next/image?url=%2Fincus-logo.png&w=256&q=75';
  const response=await request.get(src);expect(response.status()).toBe(200);expect(response.headers()['content-type']).toMatch(/^image\//);
  expect((await sharp(await response.body()).metadata()).width).toBeGreaterThan(0);
  await page.evaluate(src=>{const img=document.createElement('img');img.alt='Optimizer regression image';img.src=src;document.body.appendChild(img);},src);
  await expect.poll(()=>page.getByAltText('Optimizer regression image').evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth>0)).toBe(true);
});

test('the global theme applies to storefront surfaces and stays in sync with admin tabs', async ({ page, context }) => {
  await page.goto('/prebuilt-systems');
  await expect(page.getByRole('heading', { name: 'Gaming PCs', exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('incus_theme', 'light'));
  await page.reload();
  const gaming = page.getByRole('link').filter({ has: page.getByRole('heading', { name: 'Gaming PCs', exact: true }) });
  await expect(gaming).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  const admin = await context.newPage();
  await admin.goto('/admin');
  const adminSurface = admin.locator('[data-admin-theme]');
  await expect(adminSurface).toHaveCSS('color-scheme', 'light');
  await admin.getByRole('button', { name: 'Switch to dark mode', exact: true }).click();
  await expect(adminSurface).toHaveCSS('color-scheme', 'dark');
  await expect(gaming).toHaveCSS('background-color', 'rgb(18, 20, 26)');

  await page.goto('/returns/request');
  const reason = page.getByRole('main').getByRole('combobox');
  await expect(reason).toHaveCSS('color-scheme', 'dark');
  await admin.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
  await reason.focus();
  await expect(reason).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(reason).toHaveCSS('color-scheme', 'light');
  await admin.close();
});

test('staff can upload a real image in the dummy product gallery', async ({ page, request }) => {
  // Finish the development server's initial compilation before a browser starts
  // fetching its chunks; no response is substituted or retried.
  expect((await request.get('/admin')).status()).toBe(200);
  const hydrated = page.waitForResponse(r => r.url().endsWith('/api/auth/environment'), { timeout: 45000 });
  await page.goto('/admin');
  expect((await (await hydrated).json()).demo).toBe(true);
  await page.getByRole('button', { name: 'SUPER ADMIN', exact: true }).click();
  await expect(page.getByRole('button', { name: 'SUPER ADMIN', exact: true })).toHaveCount(0);
  if(await page.getByRole('button',{name:'Open navigation menu',exact:true}).isVisible())await page.getByRole('button',{name:'Open navigation menu',exact:true}).click();
  await page.getByRole('button', { name: /^Products/ }).first().click();
  await page.getByRole('button', { name: 'Add Product', exact: true }).click();
  const bytes = await sharp({ create: { width: 32, height: 24, channels: 3, background: 'green' } }).png().toBuffer();
  const upload = page.waitForResponse(r => r.url().endsWith('/api/admin/upload') && r.request().method() === 'POST');
  await page.locator('input[type="file"]').last().setInputFiles({ name: 'browser-fixture.png', mimeType: 'image/png', buffer: bytes });
  const response = await upload;
  expect(response.status()).toBe(200);
  expect(await response.request().headerValue('origin')).toBe(origin);
  const result = await response.json();
  const served = await page.request.get(result.url);
  expect(served.status()).toBe(200);
  expect(served.headers()['content-type']).toBe('image/webp');
  expect(served.headers()['x-content-type-options']).toBe('nosniff');
  expect((await sharp(await served.body()).metadata()).width).toBe(32);
  const preview = page.getByAltText('Product photo 1', { exact: true });
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(32);
  const rejected = await page.request.post('/api/admin/upload', { headers: { origin }, multipart: {
    file: { name: 'active.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg onload="alert(1)"/>') },
  } });
  expect(rejected.status()).toBe(415);
  const retired = await page.request.get('/uploads/legacy.svg');
  expect(retired.status()).toBe(404);

  // A denied request must receive a response while its body is still open.
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const unfinished = httpRequest(origin + '/api/admin/upload', {
      method: 'POST',
      headers: { origin, 'content-type': 'multipart/form-data; boundary=fixture', 'transfer-encoding': 'chunked' },
    }, response => {
      resolve(response.statusCode);
      unfinished.destroy();
    });
    unfinished.setTimeout(5000, () => unfinished.destroy(new Error('Upload route waited for the denied body to finish')));
    unfinished.once('error', reject);
    unfinished.flushHeaders();
  });
  expect(status).toBe(401);
});

test('saved hardware specifications and variants appear in storefront filters and PC Builder', async ({ page, request }) => {
  expect((await request.get('/admin')).status()).toBe(200);
  await page.goto('/admin');
  await page.getByRole('button', { name: 'SUPER ADMIN', exact: true }).click();
  await expect(page.getByRole('button', { name: 'SUPER ADMIN', exact: true })).toHaveCount(0);
  const key = randomUUID();
  const name = `Fixture Processor ${key.slice(0, 8)}`;
  const created = await page.request.post('/api/admin/products', { headers: { origin }, data: {
    sku: `CPU-${key}`, name, brand: 'Fixture', category_slug: 'cpu', retail_price: 300000,
    specs: { socket: ' test 123 ', tdp_watts: 120 },
    variations: [{ id: key, sku: `CPU-${key}-BOX`, name: 'Retail Box', price: 330000,
      attributes: { Configuration: 'Retail Box' }, revision: '1.1' }],
  } });
  expect(created.status(), await created.text()).toBe(200);
  const { product } = await created.json();
  const adjusted = await page.request.post('/api/admin/inventory', { headers: { origin }, data: {
    productId: product.id, variantId: key, newStockOnHand: 2, reasonCode: 'MANUAL_AUDIT',
  } });
  expect(adjusted.status(), await adjusted.text()).toBe(200);
  await page.goto('/components/cpu');
  await page.getByLabel('Filter by Socket').selectOption('TEST123');
  await expect(page.getByRole('link', { name: new RegExp(name) }).first()).toBeVisible();
  await page.goto('/builder');
  await page.getByRole('button', { name: 'Select cpu', exact: true }).click();
  const options = page.getByRole('region', { name: 'CPU options' });
  await expect(options.getByRole('button', { name: new RegExp(`View details for ${name}`) })).toBeVisible();
  await options.getByRole('button', { name: new RegExp(`View details for ${name}`) }).click();
  const details = page.getByRole('dialog', { name: new RegExp(name) });
  await expect(details.getByText('TEST123', { exact: true })).toBeVisible();
  await expect(details.getByText('120 W', { exact: true })).toBeVisible();
});

test('staff can record a return decision after bench testing a dummy pickup', async ({ page, request }) => {
  test.setTimeout(120_000);
  expect((await request.get('/admin', { timeout: 45_000 })).status()).toBe(200);
  await page.goto('/admin');
  await page.getByRole('button', { name: 'SUPER ADMIN', exact: true }).click();
  await expect(page.getByRole('button', { name: 'SUPER ADMIN', exact: true })).toHaveCount(0);
  if (await page.getByRole('button', { name: 'Open navigation menu' }).isVisible()) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
  }
  await page.getByRole('button', { name: /^Products/ }).first().click();
  await page.getByRole('button', { name: 'Add Product', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Serial number tracking' });
  await expect(toggle).not.toBeChecked();
  await page.getByText('Serial number tracking', { exact: true }).click();
  await expect(toggle).toBeChecked();
  const name = `Tracked fixture ${randomUUID().slice(0, 8)}`;
  for (const [field, value] of Object.entries({ name, brand: 'Serial fixture', sku: name, retail_price: '550000', initial_stock: '2' })) {
    await page.locator(`input[name="${field}"]`).fill(value);
  }
  const createdProduct = page.waitForResponse(r => r.url().endsWith('/api/admin/products') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Create Product in Database' }).click();
  const productResponse = await createdProduct;
  expect(productResponse.ok(), await productResponse.text()).toBe(true);
  const { product } = await productResponse.json();
  expect(product.serial_tracking_enabled).toBe(true);

  expect((await page.request.get('/api/checkout/session')).ok()).toBe(true);
  const draft = { customer: { name: 'Serial Fixture', email: 'serial-browser@example.test', phone: '081234567890' },
    fulfillmentType: 'click_and_collect', items: [{ id: product.id, quantity: 1 }] };
  const quote = await (await page.request.post('/api/checkout/quote', { data: draft })).json();
  expect(quote.success).toBe(true);
  const placed = await page.request.post('/api/checkout/create-order', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { ...draft, expectedTotal: quote.total, policyAcceptance: { accepted: true, locale: 'en', version: quote.policy.version, hash: quote.policy.hash } },
  });
  expect(placed.ok(), await placed.text()).toBe(true);
  const { orderId } = await placed.json();
  const payment = await page.request.post('/api/checkout/payment-success', { data: { orderId } });
  expect(payment.ok(), await payment.text()).toBe(true);
  const { pickupCode } = await payment.json();
  expect(pickupCode).toMatch(/^\d{4}$/);

  const url = `/admin/orders/${orderId}`;
  expect((await page.request.get(url, { timeout: 45_000 })).ok()).toBe(true);
  expect((await page.request.get(`/api${url}`, { timeout: 45_000 })).ok()).toBe(true);
  const status = await page.request.get(`/api${url}/serials`, { timeout: 45_000 });
  expect(status.ok(), await status.text()).toBe(true);
  expect((await status.json()).lines).toMatchObject([{ name, quantity: 1, pending: [], assigned: [] }]);
  await page.goto(url);
  await page.getByText('Serial numbers', { exact: true }).click();
  await expect(page.getByText('0 / 1 recorded')).toBeVisible();
  await page.getByLabel('Customer pickup code').fill(pickupCode);
  const verify = page.getByRole('button', { name: 'Verify Code and Confirm Pickup' });
  await verify.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Record every tracked unit serial number' })).toBeVisible();
  await page.getByRole('textbox', { name: `Serial numbers for ${name}` }).fill('DEMO-SN-001');
  await page.getByRole('button', { name: 'Save serial numbers' }).click();
  await expect(page.getByText('1 / 1 recorded')).toBeVisible();
  await verify.click();
  await expect(verify).toHaveCount(0);
  await expect(page.getByText('DEMO-SN-001', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save serial numbers' })).toHaveCount(0);

  const rmaResponse = await page.request.post('/api/admin/rma', {
    headers: { origin }, data: { action: 'create_return', orderId, reason: 'Serial verification fixture' }, timeout: 45_000,
  });
  expect(rmaResponse.ok(), await rmaResponse.text()).toBe(true);
  const { returnRequest } = await rmaResponse.json();
  for (const status of ['approved', 'item_received', 'inspected']) {
    const updated = await page.request.put('/api/admin/rma', { headers: { origin }, data: { rmaId: returnRequest.id, status } });
    expect(updated.ok(), await updated.text()).toBe(true);
  }
  await page.reload();
  await page.getByText('Returns and refunds', { exact: true }).click();
  const lineId = (await status.json()).lines[0].id;
  await page.getByText('Bench tests', { exact: true }).click();
  const bench = page.getByRole('form', { name: 'Record a bench test' });
  await bench.getByLabel('Item tested', { exact: true }).selectOption(lineId);
  await bench.getByLabel('Reported fault', { exact: true }).fill('Screen goes black while gaming.');
  await bench.getByLabel('Tests performed', { exact: true }).fill('Display output test and 10 minute load test.');
  await bench.getByLabel('Observations', { exact: true }).fill('Display passed. Load test reproduced the fault.');
  await bench.getByLabel('Bench-test result', { exact: true }).selectOption('fault_confirmed');
  const savedBench = page.waitForResponse(response => response.url().endsWith('/api/admin/rma/bench-tests'));
  await bench.getByRole('button', { name: 'Save bench test' }).click();
  expect((await savedBench).ok()).toBe(true);
  await expect(page.getByText('Bench test saved.')).toBeVisible();
  await page.reload();
  await page.getByText('Returns and refunds', { exact: true }).click();
  await page.getByText('Bench tests (1)', { exact: true }).click();
  await expect(page.getByText('Display passed. Load test reproduced the fault.', { exact: true })).toBeVisible();
  await page.getByText('Return decision', { exact: true }).click();
  const decision = page.getByRole('form', { name: 'Record a return decision' });
  await decision.getByLabel('Decision', { exact: true }).selectOption('replacement');
  await decision.getByLabel('Decision reason', { exact: true }).fill('Replace the GPU because the bench test reproduced the issue.');
  await decision.getByRole('button', { name: 'Save return decision' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Select at least one supporting bench test.' })).toBeVisible();
  await decision.getByRole('checkbox').first().check();
  const savedDecision = page.waitForResponse(response => response.url().endsWith('/api/admin/rma/decisions'));
  await decision.getByRole('button', { name: 'Save return decision' }).click();
  expect((await savedDecision).ok()).toBe(true);
  await expect(page.getByText('Return decision saved.', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByText('Returns and refunds', { exact: true }).click();
  await page.getByText('Return decision · Replacement', { exact: true }).click();
  const currentDecision = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Current decision · Replacement' }) });
  await expect(currentDecision.getByText('Replace the GPU because the bench test reproduced the issue.', { exact: true })).toBeVisible();
  await currentDecision.locator('summary').filter({ hasText: 'Fault confirmed' }).click();
  await expect(currentDecision.getByText('Display passed. Load test reproduced the fault.', { exact: true })).toBeVisible();
  await page.getByLabel('Return case (optional for refunds)').selectOption(returnRequest.id);
  await page.getByLabel('Returned item', { exact: true }).selectOption(lineId);
  await expect(page.getByLabel('Return disposition', { exact: true })).toHaveCount(0);
  const record = page.getByRole('button', { name: 'Record inspected receipt' });
  await expect(record).toBeDisabled();
  const serial = page.getByRole('textbox', { name: 'Returned serial numbers' });
  await serial.fill('INCORRECT-SN');
  await record.click();
  await expect(page.getByRole('alert').filter({ hasText: 'does not match a unit shipped or collected' })).toBeVisible();
  await serial.fill('demo-sn-001');
  await record.click();
  await expect(page.getByText('Serial numbers verified and inspected receipt recorded.')).toBeVisible();
  await expect(page.getByText('1 unit recorded as returned.')).toBeVisible();
});

test('staff can create a purchase order and record a partial delivery', async ({ page, request }) => {
  test.setTimeout(120_000);
  expect((await request.get('/admin', { timeout: 45_000 })).status()).toBe(200);
  await page.goto('/admin');
  await page.getByRole('button', { name: 'SUPER ADMIN', exact: true }).click();
  await expect(page.getByRole('button', { name: 'SUPER ADMIN', exact: true })).toHaveCount(0);
  if (await page.getByRole('button', { name: 'Open navigation menu' }).isVisible()) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
  }
  await page.getByRole('button', { name: 'Purchasing', exact: true }).click();
  const purchasing = page.getByRole('region', { name: 'Purchasing' });
  const stockUrl = '/api/admin/inventory?productId=cpu-1&balance=true';
  const before = await page.request.get(stockUrl, { timeout: 45_000 });
  expect(before.ok()).toBe(true);
  const stock = (await before.json()).inventory;
  const sku = 'AMD-100-100000910WOF';
  const fixture = randomUUID().slice(0, 8);
  const supplier = `Demo supplier ${fixture}`;
  const reference = `SUP-${fixture}`;
  await purchasing.getByRole('button', { name: 'New purchase order', exact: true }).click();
  await purchasing.getByRole('button', { name: 'Add supplier', exact: true }).click();
  await purchasing.getByLabel('Supplier name').fill(supplier);
  await purchasing.getByLabel('Contact details (optional)').fill('purchasing@example.test');
  await purchasing.getByRole('button', { name: 'Save supplier' }).click();
  await purchasing.getByRole('button', { name: `New purchase order for ${supplier}`, exact: true }).click();
  const order = purchasing.getByRole('form', { name: 'New purchase order' });
  await order.getByLabel('Supplier order reference (optional)').fill(reference);
  await order.getByLabel('Catalog SKU 1').fill(sku);
  await order.getByLabel('Quantity 1').fill('10');
  await order.getByLabel('Unit cost 1').fill('1000');
  await order.getByRole('button', { name: 'Create purchase order' }).click();
  await expect(purchasing.getByText('Open · 10 outstanding', { exact: true })).toBeVisible();
  const receipt = purchasing.getByRole('form', { name: 'Record delivery' });
  await receipt.getByLabel('Delivery reference (optional)').fill('BOX-001');
  await receipt.getByLabel(`Units received for ${sku}`).fill('6');
  await receipt.getByLabel(`Freight and fees for ${sku}`).fill('600');
  await receipt.getByRole('button', { name: 'Save delivery' }).click();
  await expect(purchasing.getByText('Partially received · 4 outstanding', { exact: true })).toBeVisible();
  await purchasing.getByText('BOX-001 · 6 units', { exact: true }).click();
  await expect(purchasing.getByText('Rp 1.100', { exact: true })).toBeVisible();
  expect((await (await page.request.get(stockUrl)).json()).inventory).toEqual(stock);

  await purchasing.getByRole('button', { name: 'Purchase orders', exact: true }).click();
  await expect(purchasing.getByRole('button', { name: new RegExp(`${reference}.*4 outstanding`) })).toBeVisible();

  if (await page.getByRole('button', { name: 'Open navigation menu' }).isVisible()) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
  }
  await page.getByRole('button', { name: /^Products & Stock/ }).click();
  await page.getByLabel('Search all products').fill(sku);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('link', { name: 'AMD Ryzen 7 7800X3D 8-Core 16-Thread Processor', exact: true }).click();
  await page.getByText('Purchase costs', { exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: supplier }).getByText('Rp 1.100', { exact: true })).toBeVisible();
});

test('variant cart, verified quote, dummy payment and original invoice agree', async ({ page, context }, testInfo) => {
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/products/ram-1?variation=ram-1-white-32');
  await expect(page.getByText(/Demo environment.*simulated transactions/)).toBeVisible();
  const simulator = page.getByRole('region', { name: 'Delivery Simulation' });
  await simulator.getByRole('textbox', { name: 'Postcode', exact: true }).fill('10730');
  const estimateRequest = page.waitForRequest(r => r.url().endsWith('/api/shipping/product-estimate'));
  await simulator.getByRole('button', { name: 'Estimate delivery' }).click();
  expect((await estimateRequest).postDataJSON()).toEqual({ productId: 'ram-1', variantId: 'ram-1-white-32', quantity: 1, postalCode: '10730' });
  await expect(simulator.getByRole('heading', { name: 'Delivery Type', exact: true })).toBeVisible();
  await expect(simulator.getByRole('radio')).toHaveCount(3);
  await simulator.getByText('Standard Delivery', { exact: true }).click();
  await expect(simulator.getByRole('radio', { name: /Standard Delivery/ })).toBeChecked();
  const courier = simulator.getByRole('button', { pressed: false }).filter({ hasText: 'Rp' }).first();
  await courier.click();
  await expect(simulator.getByRole('button', { pressed: true })).toBeHidden();
  await expect(simulator.getByRole('radio', { name: /Standard Delivery.*Rp/ })).toBeChecked();
  await simulator.getByText('Standard Delivery', { exact: true }).click();
  await expect(simulator.getByRole('button', { pressed: true })).toBeVisible();
  for (const [action, quantity] of [['Increase', 2], ['Decrease', 1]] as const) {
    const refreshed = page.waitForResponse(response => response.url().endsWith('/api/shipping/product-estimate') &&
      response.request().postDataJSON()?.quantity === quantity);
    await page.getByRole('button', { name: `${action} quantity`, exact: true }).click();
    const estimate = await refreshed;
    expect(estimate.ok()).toBe(true);
    expect(estimate.request().postDataJSON().postalCode).toBe('10730');
    await expect(simulator.getByRole('radio', { name: /Standard Delivery.*Rp/ })).toBeChecked();
    await expect(simulator.getByRole('textbox', { name: 'Postcode', exact: true })).toHaveValue('10730');
  }
  await page.getByRole('button', { name: 'Add to Shopping Cart', exact: true }).click();
  const cart = page.getByRole('dialog', { name: 'Shopping Cart', exact: true });
  await expect(cart.getByText('Delivery Option', { exact: true })).toHaveCount(0);
  await expect(cart.getByRole('link', { name: 'Shipping insurance (estimate)' })).toBeVisible();
  await expect(cart.getByText('Estimated subtotal for delivery')).toBeVisible();
  await page.getByRole('button', { name: 'Continue to checkout', exact: true }).click();
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.getByRole('radio', { name: /Click and Collect/ })).toBeChecked();
  await expect(page.locator('[data-persistent-header]')).toHaveCount(0);
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Contact the store', exact: true })).toHaveCount(0);
  await page.getByLabel('Email address', { exact: true }).fill('browser-buyer@example.test');
  await page.getByLabel('Contact phone', { exact: true }).fill('081234567890');
  await page.getByLabel('Pickup name', { exact: true }).fill('Browser Fixture');
  if (!await page.getByRole('button', { name: 'Review current total' }).isVisible()) {
    await page.getByRole('button', { name: /Show order summary/ }).click();
  }
  const quoteResponse = page.waitForResponse(r => r.url().endsWith('/api/checkout/quote') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Review current total' }).click();
  const quote = await (await quoteResponse).json();
  expect(quote.success, JSON.stringify(quote)).toBe(true);
  expect(quote.total).toBe(2349000);
  expect(quote.financialSnapshot.netAmount + quote.financialSnapshot.taxAmount).toBe(quote.total);
  await page.getByRole('checkbox',{name:'I accept the purchase terms and warranty policy',exact:true}).check();
  const createdResponse = page.waitForResponse(r => r.url().endsWith('/api/checkout/create-order'));
  await page.getByRole('button', { name: /^Pay now - / }).click();
  const created = await (await createdResponse).json();
  expect(created.success).toBe(true);
  await expect(page).toHaveURL(/\/checkout\/success\?orderNumber=/);
  await expect(page.getByRole('heading', { name: 'Payment received', exact: true })).toBeVisible();
  await expect(page.locator('[data-persistent-header]')).toBeVisible();
  const response = await page.request.get(`/api/orders/invoice?orderNumber=${encodeURIComponent(created.orderNumber)}`);
  const { document } = await response.json();
  expect(document.grandTotal).toBe(quote.total);
  expect(document.financialSnapshot).toEqual(quote.financialSnapshot);
  expect(document.financialSnapshot.lines[0].sku).toBe('COR-CMH32GX5M2B6000C30-W');
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download invoice', exact: true }).click();
  const download = await downloadEvent;
  const invoiceFile = testInfo.outputPath('dummy-invoice.html');
  await download.saveAs(invoiceFile);
  const html = await readFile(invoiceFile, 'utf8');
  expect(html).toContain(created.orderNumber);
  expect(html).toContain('COR-CMH32GX5M2B6000C30-W');
  expect(html).toContain('2.349.000');
  expect(html).not.toContain('Official digital tax invoice');
  const resend = page.waitForResponse(r => r.url().endsWith('/api/orders/invoice/send'));
  await page.getByRole('button', { name: 'Resend invoice email', exact: true }).click();
  expect((await resend).status()).toBe(202);
  await expect(page.getByRole('status').filter({ hasText: 'Invoice email queued.' })).toBeVisible();
  const outsider = await context.browser()!.newContext();
  try { expect((await outsider.request.get(`${origin}/api/orders/invoice?orderNumber=${encodeURIComponent(created.orderNumber)}`)).status()).toBe(404); }
  finally { await outsider.close(); }
});

test('payment steps hide storefront navigation and keep payment status controls available', async ({ page, context }, testInfo) => {
  let checks = 0;
  await context.route('**/api/checkout/midtrans/status', async route => {
    checks++;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, state: 'pending' }) });
  });
  await page.goto('/checkout/payment?orderId=fixture-payment');
  await expect(page.getByRole('heading', { name: 'Payment status', exact: true })).toBeVisible();
  await expect(page.locator('[data-persistent-header]')).toHaveCount(0);
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Contact the store', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Contact the store', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check payment', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Check payment', exact: true }).click();
  await expect.poll(() => checks).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('link', { name: 'View orders', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('focused-payment.png'), fullPage: true });
  await page.getByRole('link', { name: 'Return to checkout', exact: true }).click();
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(page.locator('[data-persistent-header]')).toHaveCount(0);
  await page.goto('/components');
  await expect(page.locator('[data-persistent-header]')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();
});

test('a cancelled demo payment can be retried with the same basket and a fresh quote', async ({ page, request }) => {
  page.on('dialog', dialog => dialog.accept());
  expect((await request.get('/checkout')).ok()).toBe(true);
  expect((await request.get('/checkout/payment')).ok()).toBe(true);
  await page.goto('/products/ram-1?variation=ram-1-white-32');
  await page.getByRole('button', { name: 'Add to Shopping Cart', exact: true }).click();
  await page.getByRole('button', { name: 'Continue to checkout', exact: true }).click();
  const fillCheckout = async (phone = '081234567890') => {
    await expect(page.getByRole('radio', { name: /Click and Collect/ })).toBeChecked();
    await page.getByLabel('Email address', { exact: true }).fill('retry-buyer@example.test');
    await page.getByLabel('Contact phone', { exact: true }).fill(phone);
    await page.getByLabel('Pickup name', { exact: true }).fill('Demo Retry Buyer');
    await page.getByRole('checkbox', { name: 'I accept the purchase terms and warranty policy', exact: true }).check();
  };
  const savedAttempt = () => page.evaluate(() => sessionStorage.getItem('tethera_pending_checkout'));
  const pay = page.getByRole('button', { name: /^Pay now - / });
  const createRequests: string[] = [];
  page.on('request', req => {
    if (req.url().endsWith('/api/checkout/create-order')) createRequests.push(req.headers()['idempotency-key']);
  });
  await page.route('**/api/checkout/midtrans/charge', route => route.fulfill({
    status: 503, json: { success: false, error: 'Payment response unavailable.' },
  }), { times: 1 });
  await fillCheckout();
  const originalOrder = page.waitForResponse(r => r.url().endsWith('/api/checkout/create-order'));
  await pay.click();
  const first = await (await originalOrder).json();
  expect(first.success).toBe(true);
  await expect(page.getByRole('alert').filter({ hasText: 'Payment response unavailable.' })).toBeVisible();
  const originalAttempt = await savedAttempt();
  expect(JSON.parse(originalAttempt!).orderId).toBe(first.orderId);

  await page.getByRole('link', { name: 'Check existing payment' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Payment is pending' })).toBeVisible();
  await page.route('**/api/checkout/midtrans/status', route => route.fulfill({
    status: 503, json: { error: 'Payment verification is temporarily unavailable.' },
  }), { times: 1 });
  await page.getByRole('button', { name: 'Check payment' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Payment verification is temporarily unavailable.' })).toBeVisible();
  expect(await savedAttempt()).toBe(originalAttempt);
  await page.getByRole('link', { name: 'Return to checkout' }).click();
  await fillCheckout('081298765432');
  await pay.click();
  await expect(page).toHaveURL(`/checkout/payment?orderId=${first.orderId}`);
  await expect(page.getByRole('status').filter({ hasText: 'Payment is pending' })).toBeVisible();
  expect(createRequests).toHaveLength(1);
  expect(await savedAttempt()).toBe(originalAttempt);

  const adminLogin = await page.request.post('/api/admin/auth', {
    headers: { origin }, data: { email: 'super_admin@demo.example', password: 'DemoOnly-2026!' },
  });
  expect(adminLogin.ok(), await adminLogin.text()).toBe(true);
  const cancellation = await page.request.patch(`/api/admin/orders/${first.orderId}`, {
    headers: { origin }, data: { nextStatus: 'cancelled', expectedStatus: 'pending_payment', notes: 'Demo expiry fixture.' },
  });
  expect(cancellation.ok(), await cancellation.text()).toBe(true);
  const closedCharge = await page.request.post('/api/checkout/midtrans/charge', { data: { orderId: first.orderId } });
  expect(closedCharge.status()).toBe(409);
  expect(await closedCharge.json()).toMatchObject({ success: false, state: 'cancelled' });

  await page.getByRole('button', { name: 'Check payment' }).click();
  await expect(page.getByRole('status').filter({ hasText: /payment expired or was cancelled/ })).toBeVisible();
  expect(await savedAttempt()).toBeNull();
  await page.getByRole('link', { name: 'Start a new checkout' }).click();
  await fillCheckout();
  const freshQuote = page.waitForResponse(r => r.url().endsWith('/api/checkout/quote'));
  const replacement = page.waitForResponse(r => r.url().endsWith('/api/checkout/create-order'));
  await pay.click();
  expect((await freshQuote).ok()).toBe(true);
  const second = await (await replacement).json();
  expect(second.orderId).not.toBe(first.orderId);
  expect(second.items.map((item: { sku: string }) => item.sku)).toEqual(first.items.map((item: { sku: string }) => item.sku));
  expect(createRequests).toHaveLength(2);
  expect(createRequests[0]).not.toBe(createRequests[1]);
  await expect(page.getByRole('heading', { name: 'Payment received', exact: true })).toBeVisible();
});

test('unpaid checkout cannot forge a bill or show a fabricated paid success', async ({ page, context }) => {
  await page.goto('/checkout/success?orderNumber=NOT-AN-OWNED-ORDER');
  await expect(page.getByRole('alert').filter({ hasText: 'Order not found' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Payment received' })).toHaveCount(0);
  await page.request.get('/api/checkout/session');
  const draft = { customer: { name: 'Negative Fixture', email: 'negative@example.test', phone: '081234567890' },
    fulfillmentType: 'click_and_collect', items: [{ id: 'cpu-1', quantity: 1, price: 1 }], total: 1 };
  const quoted = await page.request.post('/api/checkout/quote', { data: draft });
  const quote = await quoted.json();
  expect(quote.total).toBeGreaterThan(1);
  const key = randomUUID();
  expect((await page.request.post('/api/checkout/create-order', { data: { ...draft, expectedTotal: 1 }, headers: { 'Idempotency-Key': key } })).status()).toBe(409);
  const confirmed={...draft,expectedTotal:quote.total,policyAcceptance:{accepted:true,version:quote.policy.version,hash:quote.policy.hash,locale:"en"}};
  const saved = await page.request.post('/api/checkout/create-order', { data: confirmed, headers: { 'Idempotency-Key': key } });
  const order = await saved.json();
  expect(saved.status()).toBe(200);
  const replay = await page.request.post('/api/checkout/create-order', { data: confirmed, headers: { 'Idempotency-Key': key } });
  expect((await replay.json()).orderId).toBe(order.orderId);
  await page.goto(`/checkout/success?orderNumber=${encodeURIComponent(order.orderNumber)}`);
  await expect(page.getByRole('heading', { name: 'Order received', exact: true })).toBeVisible();
  await expect(page.getByText(/payment is not confirmed yet/i)).toBeVisible();
  const outsider = await context.browser()!.newContext();
  try { expect((await outsider.request.get(`${origin}/api/admin/jobs`)).status()).toBe(401); }
  finally { await outsider.close(); }
});

test('pickup readiness requires confirmation on the dashboard and dedicated order page', async ({ page, request }) => {
  test.setTimeout(120_000);
  expect((await request.get('/admin', { timeout: 45_000 })).ok()).toBe(true);
  expect((await request.get('/admin/orders/ord-1007', { timeout: 45_000 })).ok()).toBe(true);
  expect((await page.request.get('/api/checkout/session')).ok()).toBe(true);
  const draft = {
    customer: { name: 'Pickup Confirmation Fixture', email: 'pickup-confirmation@example.test', phone: '081234567890' },
    fulfillmentType: 'click_and_collect', items: [], customPCs: [{ name: 'Pickup Demo PC', serviceTier: { id: 'srv-standard' }, parts: {
      cpu: { id: 'cpu-1' }, motherboard: { id: 'mb-1' }, ram: { id: 'ram-1', variantId: 'ram-1-white-32' },
      storage_primary: { id: 'str-1' }, case: { id: 'cas-1' }, psu: { id: 'psu-1' }, cooler: { id: 'clr-1' },
    } }],
  };
  const quote = await (await page.request.post('/api/checkout/quote', { data: draft })).json();
  expect(quote.success, JSON.stringify(quote)).toBe(true);
  const create = await page.request.post('/api/checkout/create-order', {
    headers: { 'Idempotency-Key': randomUUID() }, data: { ...draft, expectedTotal: quote.total,
      policyAcceptance: { accepted: true, locale: 'en', version: quote.policy.version, hash: quote.policy.hash } },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const { orderId, orderNumber, trackingToken } = await create.json();
  expect((await page.request.post('/api/checkout/payment-success', { data: { orderId } })).ok()).toBe(true);
  const receipt = `/checkout/success?orderNumber=${encodeURIComponent(orderNumber)}`;
  await page.goto(receipt);
  await expect(page.getByText('Wait for pickup confirmation before visiting.', { exact: true })).toBeVisible();
  const login = await page.request.post('/api/admin/auth', {
    headers: { origin }, data: { email: 'super_admin@demo.example', password: 'DemoOnly-2026!' },
  });
  expect(login.ok(), await login.text()).toBe(true);
  const orderPage = `/admin/orders/${orderId}`;
  const detailPath = `/api${orderPage}`;
  const testing = await page.request.put(detailPath, {
    headers: { origin }, data: { nextStatus: 'testing_bench', expectedStatus: 'assembly_in_progress' },
  });
  expect(testing.ok(), await testing.text()).toBe(true);
  const status = async () => {
    const response = await page.request.get(detailPath, { maxRetries: 2 });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).order.status;
  };

  async function respondToConfirmation(button: ReturnType<typeof page.getByRole>, accept: boolean) {
    const shown = page.waitForEvent('dialog');
    const click = button.click();
    const dialog = await shown;
    const message = dialog.message();
    if (accept) await dialog.accept(); else await dialog.dismiss();
    await click;
    expect(dialog.type()).toBe('confirm');
    expect(message).toContain('Mark this order Ready for Pickup?');
  }

  await page.goto('/admin');
  const recentOrder = page.getByRole('row').filter({ has: page.locator(`a[href="${orderPage}"]`) });
  await respondToConfirmation(recentOrder.getByRole('button', { name: 'Mark Ready for Pickup', exact: true }), false);
  expect(await status()).toBe('testing_bench');

  await page.goto(orderPage);
  const ready = page.getByRole('button', { name: /Mark Ready for Pickup/ });
  await respondToConfirmation(ready, false);
  expect(await status()).toBe('testing_bench');
  const saved = page.waitForResponse(response => response.url().endsWith(detailPath) && response.request().method() === 'PUT');
  await respondToConfirmation(ready, true);
  const response = await saved;
  expect(response.ok(), await response.text()).toBe(true);
  expect(await status()).toBe('ready_for_pickup');
  await page.goto(`/orders/track?token=${encodeURIComponent(trackingToken)}`);
  await expect(page.getByText('Your order is ready for pickup.', { exact: true })).toBeVisible();
  await page.goto(receipt);
  await expect(page.getByText('Your order is ready for pickup.', { exact: true })).toBeVisible();
});

test('a prebuilt add-to-cart tells the customer to wait for pickup confirmation', async ({ page }) => {
  await page.goto('/products/pb-1');
  await page.getByRole('button', { name: 'Add to Shopping Cart', exact: true }).click();
  const cart = page.getByRole('dialog', { name: 'Shopping Cart', exact: true });
  await expect(cart.getByText('Apex RTX 4080S', { exact: true })).toBeVisible();
  await expect(cart.getByText(/Wait for pickup confirmation before visiting/)).toBeVisible();
  await expect(cart.getByText(/Ready in 60/)).toHaveCount(0);
});

test('catalogue pages remain visible when a later page is slow or fails', async ({ page, request }) => {
  const source = await request.get('/api/products?slot=cpu&limit=2');
  expect(source.ok()).toBe(true);
  const { products } = await source.json();
  const [first, second] = products;
  expect(first?.id).toBeTruthy();
  expect(second?.id).toBeTruthy();

  let releasePage: () => void = () => {};
  const holdPage = new Promise<void>((resolve) => { releasePage = resolve; });
  const requested: number[] = [];
  await page.route(url => url.pathname === '/api/products' && url.searchParams.has('page') && !url.searchParams.has('slot'), async route => {
    const number = Number(new URL(route.request().url()).searchParams.get('page'));
    requested.push(number);
    if (number === 2 && requested.length === 2) {
      await holdPage;
      await route.fulfill({ status: 503, json: { success: false } });
      return;
    }
    await route.fulfill({ json: { success: true, products: number === 1 ? [first] : [second], pagination: { totalPages: 2 } } });
  });

  try {
    await page.goto('/components');
    const firstTile = page.getByRole('link', { name: first.name, exact: true }).first();
    await expect(firstTile).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading more catalogue results' })).toBeVisible();
    releasePage();
    await expect(page.getByRole('alert').filter({ hasText: 'Some catalogue results could not be loaded' })).toBeVisible();
    await expect(firstTile).toBeVisible();
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByRole('link', { name: second.name, exact: true }).first()).toBeVisible();
    await expect(firstTile).toBeVisible();
    expect(requested).toEqual([1, 2, 2]);
  } finally {
    releasePage();
  }
});

test('the prebuilt editor enables component choices from the first catalogue page', async ({ page, request }) => {
  const admin = await page.request.post('/api/admin/auth', {
    headers: { origin }, data: { email: 'super_admin@demo.example', password: 'DemoOnly-2026!' },
  });
  expect(admin.ok(), await admin.text()).toBe(true);
  const source = await request.get('/api/products?slot=cpu&limit=2');
  expect(source.ok()).toBe(true);
  const { products } = await source.json();
  const first = products[0];

  let releasePage: () => void = () => {};
  const holdPage = new Promise<void>((resolve) => { releasePage = resolve; });
  await page.route(url => url.pathname === '/api/products' && url.searchParams.has('page') && !url.searchParams.has('slot'), async route => {
    if (new URL(route.request().url()).searchParams.get('page') === '1') {
      await route.fulfill({ json: { success: true, products: [first], pagination: { totalPages: 2 } } });
    } else {
      await holdPage;
      await route.fulfill({ status: 503, json: { success: false } });
    }
  });
  try {
    await page.goto('/admin/products/pb-1');
    const cpu = page.getByRole('combobox', { name: 'Processor (CPU)', exact: true });
    await expect(cpu).toBeEnabled();
    await cpu.selectOption(first.id);
    await expect(cpu).toHaveValue(first.id);
    releasePage();
    await expect(page.getByRole('alert').filter({ hasText: 'Some catalogue results could not be loaded' })).toBeVisible();
    await expect(cpu).toBeEnabled();
    await expect(cpu).toHaveValue(first.id);
  } finally {
    releasePage();
  }
});

test('the warranty page lets customers claim four items independently across two orders', async ({ page, request }) => {
  expect((await request.get('/account')).ok()).toBe(true);
  const email = 'alex.gamer@example.com';
  const login = await page.request.post('/api/auth/login', { data: { identifier: email, password: 'DemoOnly-2026!' } });
  expect(login.ok()).toBe(true);
  expect((await page.request.get('/api/auth/me')).ok()).toBe(true);

  async function purchase(ids: string[]) {
    const draft = {
      customer: { name: 'Demo Warranty Buyer', email, phone: '081234567890' },
      fulfillmentType: 'click_and_collect', items: ids.map(id => ({ id, quantity: 1 })),
    };
    const quote = await (await page.request.post('/api/checkout/quote', { data: draft })).json();
    expect(quote.success).toBe(true);
    const create = await page.request.post('/api/checkout/create-order', {
      headers: { 'Idempotency-Key': randomUUID() }, data: { ...draft, expectedTotal: quote.total,
        policyAcceptance: { accepted: true, locale: 'en', version: quote.policy.version, hash: quote.policy.hash } },
    });
    expect(create.ok(), await create.text()).toBe(true);
    const order = await create.json();
    expect((await page.request.post('/api/checkout/payment-success', { data: { orderId: order.orderId } })).ok()).toBe(true);
    return order as { orderId: string; orderNumber: string; items: { id: string; name: string }[] };
  }

  const first = await purchase(['cpu-1', 'mb-1']);
  const second = await purchase(['cpu-2', 'mb-2']);
  expect((await page.request.get('/api/account/warranty')).ok()).toBe(true);
  await page.goto('/account?tab=warranty');
  const warranty = page.getByRole('region', { name: 'Warranty', exact: true });
  const targets = [first, second].flatMap(order => order.items.map(item => ({ order, item })));
  await expect(warranty.getByRole('article').filter({ hasText: new RegExp(`${first.orderNumber}|${second.orderNumber}`) })).toHaveCount(4);
  const references = new Set<string>();
  for (const { order, item } of targets) {
    const tile = warranty.getByRole('article').filter({ hasText: `Order ${order.orderNumber}` }).filter({
      has: page.getByRole('heading', { name: item.name, exact: true }),
    });
    await tile.getByRole('button', { name: 'Start warranty claim' }).click();
    await tile.getByLabel('Describe the issue').fill('The item failed during normal demo testing.');
    const submitted = page.waitForResponse(r => r.url().endsWith('/api/account/warranty') && r.request().method() === 'POST');
    await tile.getByRole('button', { name: 'Submit claim', exact: true }).click();
    const response = await submitted;
    expect(response.ok(), await response.text()).toBe(true);
    expect(response.request().postDataJSON()).toMatchObject({ orderId: order.orderId, itemId: item.id, quantity: 1 });
    const { claim } = await response.json();
    references.add(claim.reference);
    await expect(tile.getByText(`${claim.reference} · Submitted`, { exact: true })).toBeVisible();
  }
  expect(references.size).toBe(4);

  const adminLogin = await page.request.post('/api/admin/auth', {
    headers: { origin }, data: { email: 'super_admin@demo.example', password: 'DemoOnly-2026!' },
  });
  expect(adminLogin.ok(), await adminLogin.text()).toBe(true);
  const history = await page.request.get(`/api/admin/rma?orderId=${first.orderId}`);
  expect(history.ok(), await history.text()).toBe(true);
  const { returnRequests } = await history.json();
  const [claimed, other] = first.items;
  const claim = returnRequests.find((entry: { warranty_order_item_id: string }) => entry.warranty_order_item_id === claimed.id);
  for (const status of ['approved', 'item_received']) {
    const transition = await page.request.put('/api/admin/rma', { headers: { origin }, data: { rmaId: claim.id, status } });
    expect(transition.ok(), await transition.text()).toBe(true);
  }
  const recordBench = (orderItemId: string) => page.request.post('/api/admin/rma/bench-tests', {
    headers: { origin, 'Idempotency-Key': randomUUID() }, data: { rmaId: claim.id, orderItemId,
      reportedFault: 'Intermittent failure', testsPerformed: 'Load test', observations: 'Failed under load', result: 'fault_confirmed' },
  });
  expect((await recordBench(other.id)).status()).toBe(409);
  const recorded = await recordBench(claimed.id);
  expect(recorded.ok(), await recorded.text()).toBe(true);
  expect((await recorded.json()).benchTest.order_item_id).toBe(claimed.id);
});

test('customer sign-out waits for confirmation and clears shared-browser checkout data', async ({ page, context, request }) => {
  // Prepare the development server's route bundles before the browser hydrates.
  expect((await request.get('/account')).ok()).toBe(true);
  expect((await request.get('/checkout')).ok()).toBe(true);
  const checkoutSession = await page.request.get('/api/checkout/session');
  expect(checkoutSession.ok()).toBe(true);
  const login = await page.request.post('/api/auth/login', {
    data: { identifier: 'alex.gamer@example.com', password: 'DemoOnly-2026!' },
  });
  expect(login.ok()).toBe(true);
  expect((await page.request.get('/api/auth/me')).ok()).toBe(true);
  await page.goto('/account');
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  await expect(signOut).toBeEnabled();
  await page.evaluate(() => {
    localStorage.setItem('tethera_user_location_v2', JSON.stringify({ confirmed: true, location: {
      address: 'Jl. Dummy 12', city: 'Jakarta Pusat', subdistrict: 'Sawah Besar', province: 'DKI Jakarta', postalCode: '10730',
    } }));
    localStorage.setItem('tethera_user_location', 'Old delivery address');
    localStorage.setItem('incus_theme', 'light');
    sessionStorage.setItem('tethera_last_order', 'Dummy receipt');
  });

  const checkout = await context.newPage();
  await checkout.goto('/products/ram-1?variation=ram-1-white-32');
  await checkout.getByRole('button', { name: 'Add to Shopping Cart', exact: true }).click();
  await checkout.getByRole('button', { name: 'Continue to checkout', exact: true }).click();
  await expect(checkout.getByLabel('Email address', { exact: true })).toHaveValue('alex.gamer@example.com');
  await checkout.evaluate(() => sessionStorage.setItem('tethera_pending_checkout', 'Dummy checkout draft'));

  let releaseFailure = () => {};
  const failure = new Promise<void>(resolve => { releaseFailure = resolve; });
  await page.route('**/api/auth/logout', async route => {
    await failure;
    await route.fulfill({ status: 503, json: { success: false } });
  }, { times: 1 });
  await signOut.click();
  await expect(page.getByRole('button', { name: 'Signing out…', exact: true })).toBeDisabled();
  await expect(page).toHaveURL(/\/account$/);
  releaseFailure();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not sign out. Please retry.' })).toBeVisible();
  await expect(signOut).toBeEnabled();
  expect((await page.request.get('/api/auth/me')).ok()).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem('tethera_last_order'))).toBe('Dummy receipt');
  expect(await checkout.evaluate(() => sessionStorage.getItem('tethera_pending_checkout'))).toBe('Dummy checkout draft');

  await signOut.click();
  await expect(page).toHaveURL(/\/auth$/);
  expect((await page.request.get('/api/auth/me')).status()).toBe(401);
  expect((await context.cookies()).some(cookie => cookie.name === 'tethera_guest_token')).toBe(false);
  await expect(checkout.getByRole('link', { name: 'Log in for saved addresses' })).toBeVisible();
  await expect(checkout.getByLabel('Email address', { exact: true })).toHaveValue('');
  await checkout.getByRole('radio', { name: /^Delivery Courier/ }).click();
  await expect(checkout.getByPlaceholder(/Street address/)).toHaveValue('');
  expect(await page.evaluate(() => sessionStorage.getItem('tethera_last_order'))).toBeNull();
  expect(await checkout.evaluate(() => [localStorage.getItem('tethera_user_location_v2'),
    localStorage.getItem('tethera_user_location'), sessionStorage.getItem('tethera_pending_checkout'),
    localStorage.getItem('incus_theme')])).toEqual([null, null, null, 'light']);
});

test('customer sign-in and the admin dummy queue work through the browser', async ({ page }) => {
  await page.goto('/auth');
  await page.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await page.locator('#signin-identifier').fill('alex.gamer@example.com');
  await page.locator('#signin-password').fill('DemoOnly-2026!');
  await page.locator('form').filter({ has: page.locator('#signin-password') }).getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
  const me = await page.request.get('/api/auth/me');
  expect((await me.json()).user.email).toBe('alex.gamer@example.com');
  await page.goto('/privacy/requests');
  await expect(page.getByRole('heading', {name:'Personal data requests',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Download account JSON',exact:true})).toBeDisabled();
  const sentCode=page.waitForResponse(r=>r.url().endsWith('/api/auth/send-otp'));
  await page.getByRole('button',{name:'Send fresh code',exact:true}).click();
  const codeReceipt=await(await sentCode).json();expect(codeReceipt.demo).toBe(true);
  await page.getByLabel('Verification code',{exact:true}).fill(codeReceipt.demoCode);
  await page.getByRole('button',{name:'Verify code',exact:true}).click();
  await expect(page.getByRole('button',{name:'Download account JSON',exact:true})).toBeEnabled();
  const downloadEvent=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download account JSON',exact:true}).click();
  const download=await downloadEvent;const exported=JSON.parse(await readFile((await download.path())!,'utf8'));
  expect(exported.profile.email).toBe('alex.gamer@example.com');
  expect(JSON.stringify(exported)).not.toMatch(/token_hash|internal_evidence|password|cost_price/);
  await page.getByRole('combobox',{name:'Request type',exact:true}).selectOption('erasure');
  await page.getByLabel('Details (optional; do not send passwords or identity documents)',{exact:true}).fill('Dummy erasure request; assess retention before any action.');
  const submittedRequest=page.waitForResponse(r=>r.url().endsWith('/api/account/privacy')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Submit data request',exact:true}).click();
  const privacyReceipt=await(await submittedRequest).json();expect(privacyReceipt.success).toBe(true);
  await expect(page.getByRole('status').filter({hasText:'Request received for review.'})).toBeVisible();
  await page.goto('/admin');
  await page.getByRole('button', { name: 'SUPER ADMIN', exact: true }).click();
  await expect(page.getByRole('button', { name: 'SUPER ADMIN', exact: true })).toHaveCount(0);
  // Select System & Operations using the real navigation after staff authentication.
  if(await page.getByRole("button",{name:"Open navigation menu",exact:true}).isVisible())await page.getByRole("button",{name:"Open navigation menu",exact:true}).click();
  await page.getByRole('button', { name: /^System & Operations/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Background jobs & notifications' })).toBeVisible();
  await expect(page.getByRole('heading',{name:'Operations & privacy review',exact:true})).toBeVisible();
  const privacyCard=page.locator('article').filter({hasText:privacyReceipt.request.id});
  await expect(privacyCard).toBeVisible();
  const respondToReview=(dialog: import('@playwright/test').Dialog)=>dialog.accept(dialog.message().startsWith('Customer-visible')?'Your request is being reviewed. No records were erased.':'PRIVATE-DUMMY-REVIEW-REFERENCE');
  page.on('dialog',respondToReview);
  const reviewed=page.waitForResponse(r=>r.url().endsWith('/api/admin/privacy')&&r.request().method()==='POST');
  await privacyCard.getByRole('button',{name:'Start review',exact:true}).click();
  expect((await reviewed).status()).toBe(200);page.off('dialog',respondToReview);
  await expect(privacyCard.getByText('erasure / in_review',{exact:true})).toBeVisible();
  const ownedPrivacy=await(await page.request.get('/api/account/privacy')).json();
  expect(JSON.stringify(ownedPrivacy)).not.toMatch(/PRIVATE-DUMMY-REVIEW-REFERENCE|internal_evidence|decided_by/);
  const ran = page.waitForResponse(r => r.url().endsWith('/api/admin/jobs') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run dummy worker now', exact: true }).click();
  expect((await ran).status()).toBe(200);
  expect((await page.request.post('/api/admin/auth', { headers: { origin }, data: { email: 'support_agent@demo.example', password: 'DemoOnly-2026!' } })).ok()).toBe(true);
  expect((await page.request.get('/api/admin/jobs')).ok()).toBe(true);
  const denied = await page.request.post('/api/admin/jobs', { headers: { origin }, data: { action: 'run_demo' } });
  expect(denied.status()).toBe(403);
  expect((await denied.json()).error).toMatch(/permission/);
  expect((await page.request.get('/api/admin/privacy')).status()).toBe(403);
});

test('admin overview and order workflow use the selected theme independently of the storefront', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/admin');
  const signIn = page.getByRole('button', { name: 'SUPER ADMIN', exact: true });
  await expect(signIn).toBeVisible({ timeout: 45000 });
  await page.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await signIn.click();

  const lightGradient = 'linear-gradient(to right, rgb(255, 255, 255), rgb(241, 245, 249))';
  const darkGradient = 'linear-gradient(to right, rgb(18, 20, 26), rgb(22, 27, 34))';
  const overviewPanels = page.locator('.admin-gradient-panel');
  await expect(overviewPanels).toHaveCount(8);
  for (const panel of await overviewPanels.all()) {
    await expect(panel).toHaveCSS('background-image', lightGradient);
  }
  const salesPanel = overviewPanels.filter({ hasText: "Weekly Net Sales" });
  await expect(salesPanel.getByText(/Rp [\d.]+/)).toBeVisible();
  const openMenu = page.getByRole("button", { name: "Open navigation menu" });
  if (await openMenu.isVisible()) await openMenu.click();
  await page.getByRole("button", { name: "Sales Analytics", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sales & Profit Analytics" })).toBeVisible();
  await expect(page.getByText("Weekly Merchandise Gross Profit", { exact: true })).toBeVisible();
  if (await openMenu.isVisible()) await openMenu.click();
  await page.getByRole("button", { name: "Overview", exact: true }).click();

  const [orderTab] = await Promise.all([
    page.waitForEvent('popup'),
    page.locator('a[href^="/admin/orders/"]').first().click(),
  ]);
  await expect(page).toHaveURL(/\/admin$/);
  const workflow = orderTab.locator('.admin-order-workflow');
  await expect(workflow).toHaveCSS('background-image', lightGradient);
  await expect(workflow.locator('h1')).toHaveCSS('color', 'rgb(23, 32, 51)');
  await orderTab.getByRole('button', { name: 'Switch to dark mode', exact: true }).click();
  await expect(workflow).toHaveCSS('background-image', darkGradient);
  await orderTab.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
  await orderTab.reload();
  await expect(workflow).toHaveCSS('background-image', lightGradient);
});

test('discount code fields stay light on focus when the storefront is dark', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('incus_admin_theme', 'light'));
  await page.goto('/admin?tab=promotions');
  await page.getByRole('button', { name: 'SUPER ADMIN', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.getByRole('button', { name: 'Create discount code', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create discount code' });
  for (const field of [
    dialog.getByRole('textbox', { name: 'Promo code', exact: true }),
    dialog.getByRole('spinbutton', { name: 'Discount (%)', exact: true }),
    dialog.getByLabel('Starts on', { exact: true }),
    dialog.getByRole('combobox', { name: 'Discount type', exact: true }),
  ]) {
    await field.focus();
    await expect(field).toHaveCSS('background-color', 'rgb(248, 250, 252)');
    await expect(field).toHaveCSS('color', 'rgb(23, 32, 51)');
    await expect(field).toHaveCSS('border-top-color', 'rgb(2, 132, 199)');
  }
});

test('staff can search the complete dummy catalog and navigate result pages', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: 'SUPER ADMIN', exact: true }).click();
  await expect(page.getByRole('button', { name: 'SUPER ADMIN', exact: true })).toHaveCount(0);
  const batch = `Paging-${randomUUID().slice(0,8)}`;
  for(let n=0;n<52;n++) {
    const response = await page.request.post('/api/admin/products', { headers: { origin }, data: { name: `${batch} item ${n}`, brand: batch, sku: `${batch}-${n}`, retail_price: 1000, initial_stock: 3, category_slug: 'processors' } });
    expect(response.status()).toBe(200);
  }
  if(await page.getByRole('button',{name:'Open navigation menu',exact:true}).isVisible())await page.getByRole('button',{name:'Open navigation menu',exact:true}).click();
  await page.getByRole('button', { name: /^Products/ }).first().click();
  await page.getByLabel('Search all products', {exact:true}).fill(batch);
  const firstResponse=page.waitForResponse(r => r.url().includes('/api/admin/products?') && r.url().includes(batch));
  await page.getByRole('button',{name:'Search',exact:true}).click();
  const first=await (await firstResponse).json();
  expect(first.products).toHaveLength(50); expect(first.pagination.total).toBe(52);
  await expect(page.getByRole('status').filter({hasText:'Page 1 of 2'})).toBeVisible();
  const secondResponse=page.waitForResponse(r => r.url().includes('/api/admin/products?') && new URL(r.url()).searchParams.get('page')==='2');
  await page.getByRole('button',{name:'Next',exact:true}).click();
  const second=await (await secondResponse).json();
  expect(second.products).toHaveLength(2);
  expect(new Set([...first.products,...second.products].map(p=>p.id)).size).toBe(52);
  await expect(page.getByRole('status').filter({hasText:'Page 2 of 2'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Next',exact:true})).toBeDisabled();
  await expect(page.getByText(second.products[0].name,{exact:true}).first()).toBeVisible();
});

test('a qualifying purchase unlocks a free gift in the cart and checkout', async ({ page, request }) => {
  test.setTimeout(120_000);
  const code = `GIFT-${randomUUID().slice(0, 8).toUpperCase()}`;
  const login = await page.request.post('/api/admin/auth', {
    headers: { origin }, data: { email: 'super_admin@demo.example', password: 'DemoOnly-2026!' },
  });
  expect(login.ok(), await login.text()).toBe(true);
  const promotion = await page.request.post('/api/admin/promotions', {
    headers: { origin },
    data: {
      code, title: 'Demo free gift', discount_type: 'buy_x_get_y', discount_value: 0, is_active: true,
      buy_x_get_y: { buy_sku: 'AMD-100-100000910WOF', buy_quantity: 1, get_sku: 'AMD-100-100000593WOF', get_discount_percent: 100 },
    },
  });
  expect(promotion.ok(), await promotion.text()).toBe(true);
  expect((await request.get('/checkout', { timeout: 45000 })).ok()).toBe(true);

  const cart = page.getByRole('dialog', { name: 'Shopping Cart', exact: true });
  const giftName = 'AMD Ryzen 9 7950X 16-Core 32-Thread Processor';
  const discountField = cart.getByRole('textbox', { name: 'Discount code' });
  async function addProduct(id: string) {
    await page.goto(`/products/${id}`);
    await page.getByRole('button', { name: 'Add to Shopping Cart', exact: true }).click();
  }
  async function applyCode() {
    await discountField.fill(code);
    await cart.getByRole('button', { name: 'Apply', exact: true }).click();
  }

  await addProduct('cpu-2');
  await applyCode();
  await expect(cart.getByRole('alert')).toHaveText(/Buy X Get Y promotion not met/);
  await expect(cart.getByText('Rp 0', { exact: true })).toHaveCount(0);
  await addProduct('cpu-1');
  await applyCode();
  await expect(cart.getByText('Rp 0', { exact: true })).toBeVisible();
  await cart.getByRole('button', { name: 'Remove item' }).last().click();
  await expect(cart.getByText('Rp 0', { exact: true })).toHaveCount(0);
  await expect(cart.getByText(giftName, { exact: true })).toBeVisible();
  await addProduct('cpu-1');
  await applyCode();
  await expect(cart.getByText('Rp 0', { exact: true })).toBeVisible();
  await cart.getByRole('button', { name: 'Continue to checkout' }).click();
  await expect(page).toHaveURL(/\/checkout$/);

  await page.getByLabel('Email address', { exact: true }).fill('gift-fixture@example.test');
  await page.getByLabel('Contact phone', { exact: true }).fill('081234567890');
  await page.getByLabel('Pickup name', { exact: true }).fill('Gift Fixture');
  const showSummary = page.getByRole('button', { name: /Show order summary/ });
  if (await showSummary.isVisible()) await showSummary.click();
  await expect(page.getByText(code, { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText('Rp 0', { exact: true }).filter({ visible: true })).toBeVisible();
  const quote = page.waitForResponse(response => response.url().endsWith('/api/checkout/quote'));
  await page.getByRole('button', { name: 'Review current total' }).click();
  const response = await quote;
  expect(response.ok(), await response.text()).toBe(true);
  const verified = await response.json();
  expect(verified.lines).toEqual(expect.arrayContaining([
    expect.objectContaining({ product_id: 'cpu-2', gross_total_snapshot: 0 }),
    expect.objectContaining({ product_id: 'cpu-1', gross_total_snapshot: verified.total }),
  ]));
  expect(verified.total).toBeGreaterThan(0);
});

test('English checkout and returns stay English despite a retired Indonesian preference',async({page,context})=>{
  await context.addCookies([{name:'tethera_locale',value:'id',url:origin}]);
  await page.goto('/products/ram-1?variation=ram-1-white-32');
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  await expect(page.getByRole('status').filter({hasText:'Demo environment'})).toBeVisible();
  await page.getByRole('button',{name:'Add to Shopping Cart',exact:true}).click();
  await page.getByRole('button',{name:'Continue to checkout',exact:true}).click();
  await expect(page).toHaveURL(/\/checkout$/);
  await page.getByLabel('Email address',{exact:true}).fill('bahasa-fixture@example.test');
  await page.getByLabel('Contact phone',{exact:true}).fill('08170815555');
  await page.getByLabel('Pickup name',{exact:true}).fill('Sukarno');
  const acknowledgement=page.getByRole('checkbox',{name:'I accept the purchase terms and warranty policy',exact:true});
  await expect(acknowledgement).not.toBeChecked();
  if(!await page.getByRole('button',{name:'Review current total',exact:true}).isVisible())await page.getByRole('button',{name:/Show order summary/}).click();
  const quote=page.waitForResponse(r=>r.url().endsWith('/api/checkout/quote')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Review current total',exact:true}).click();
  expect((await quote).status()).toBe(200);
  await acknowledgement.check();
  const createdResponse=page.waitForResponse(r=>r.url().endsWith('/api/checkout/create-order'));
  await page.getByRole('button',{name:/^Pay now -/}).click();
  const created=await(await createdResponse).json();expect(created.success).toBe(true);
  await expect(page.getByRole('heading',{name:'Payment received',exact:true})).toBeVisible();
  await page.goto('/warranty');
  await expect(page.getByRole('heading',{name:'Warranty and returns',exact:true})).toBeVisible();
  await expect(page.getByRole('status').filter({hasText:'Sample policies'})).toBeVisible();
  await page.getByRole('link',{name:'Submit or check a return request',exact:true}).click();
  await page.getByLabel('Order number',{exact:true}).fill(created.orderNumber);
  await page.getByLabel('Describe the issue',{exact:true}).fill('Contoh masalah perangkat untuk simulasi pemeriksaan.');
  await page.getByRole('button',{name:'Submit request',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Request received for assessment.'})).toBeVisible();
  await page.goto('/contact');
  await expect(page.getByText(/incuscomputers@gmail.com/).first()).toBeVisible();
  await expect(page.getByText('Mangga Dua Mall Lt. 3 No. 36, 10730',{exact:true}).first()).toBeVisible();
  expect(await page.locator('a[href^="https://wa.me/"]').count()).toBe(0);
  expect(await page.locator('a[href^="mailto:"]').count()).toBe(0);
  await expect(page.getByLabel('Bahasa / Language',{exact:true})).toHaveCount(0);
  await page.goto('/terms');
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  await expect(page.getByRole('heading',{name:'Purchase terms',exact:true})).toBeVisible();
});
