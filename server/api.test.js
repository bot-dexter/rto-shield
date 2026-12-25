import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { Job } from './models/Job.js';
import { Order } from './models/Order.js';
import { Store } from './models/Store.js';
import { WebhookEvent } from './models/WebhookEvent.js';
import { processNextJob, reclaimStaleJobs } from './queue.js';
import { signWebhookPayload } from './webhook.js';

// Synthetic test data only; uses a dedicated test DB and deletes only its own created records.
const TEST_MONGO_URL = process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27017/rto_shield_test_p2';
const TEST_JWT_SECRET = randomBytes(32).toString('hex');
const RUN_ID = `TEST-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

const createdStoreIds = [];
const createdOrderIds = [];

let server;
let baseUrl;
let storeACookie;
let storeBCookie;
let storeAInfo;
let storeBInfo;

before(async () => {
  await mongoose.connect(TEST_MONGO_URL);
  await Promise.all([Store.init(), Order.init()]);
  const app = createApp({ jwtSecret: TEST_JWT_SECRET });
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (createdOrderIds.length > 0) {
    await Job.deleteMany({ orderRef: { $in: createdOrderIds } });
    await Order.deleteMany({ _id: { $in: createdOrderIds } });
  }
  if (createdStoreIds.length > 0) {
    await WebhookEvent.deleteMany({ storeId: { $in: createdStoreIds } });
    await Job.deleteMany({ storeId: { $in: createdStoreIds } });
    await Store.deleteMany({ _id: { $in: createdStoreIds } });
  }
  await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
});

async function api(path, { method = 'GET', body, rawBody, cookie, headers = {} } = {}) {
  const opts = { method, headers: { ...headers } };
  if (cookie) opts.headers.Cookie = cookie;
  if (rawBody !== undefined) {
    opts.body = rawBody;
    if (!opts.headers['Content-Type']) opts.headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    opts.body = JSON.stringify(body);
    opts.headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, opts);
  const data = await res.json().catch(() => null);
  const setCookie = res.headers.get('set-cookie') || '';
  const sessionCookie = setCookie.split(';')[0] || '';
  return { status: res.status, data, setCookie, sessionCookie };
}

function makeOrderPayload(suffix, overrides = {}) {
  return {
    orderId: `${RUN_ID}-${suffix}`,
    phone: '9000000001',
    address: '12, Second Floor, Main Market Road, Delhi',
    pincode: '110001',
    amount: 999,
    payment: 'COD',
    ...overrides,
  };
}

async function createOrder(cookie, suffix, overrides = {}) {
  const res = await api('/api/orders', {
    method: 'POST',
    cookie,
    body: makeOrderPayload(suffix, overrides),
  });
  if (res.status === 201 && res.data?._id) createdOrderIds.push(res.data._id);
  return res;
}

test('GET /api/health reports database connected (public) and sets security headers', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(data, { status: 'ok', db: 'connected' });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('protected endpoints reject unauthenticated requests with 401', async () => {
  assert.equal((await api('/api/auth/me')).status, 401);
  assert.equal((await api('/api/orders')).status, 401);
  assert.equal((await api('/api/orders', { method: 'POST', body: makeOrderPayload('unauth') })).status, 401);
  assert.equal((await api('/api/orders/000000000000000000000001', { method: 'PATCH', body: { status: 'delivered' } })).status, 401);
});

test('signup creates two stores with HttpOnly session cookies and validates input', async () => {
  assert.equal((await api('/api/auth/signup', { method: 'POST', body: { storeName: 'A', email: 'bad', password: '123' } })).status, 400);

  const emailA = `store-a-${RUN_ID.toLowerCase()}@example.test`;
  const signupA = await api('/api/auth/signup', {
    method: 'POST',
    body: { storeName: 'Alpha Crafts', email: emailA, password: 'TestPassword123!' },
  });
  assert.equal(signupA.status, 201);
  assert.equal(signupA.data.store.storeName, 'Alpha Crafts');
  assert.equal(signupA.data.store.passwordHash, undefined);
  assert.match(signupA.setCookie, /HttpOnly/i);
  assert.match(signupA.setCookie, /SameSite=Lax/i);
  storeACookie = signupA.sessionCookie;
  storeAInfo = signupA.data.store;
  createdStoreIds.push(storeAInfo.id);

  // Duplicate email returns 409 with account-specific message.
  const dup = await api('/api/auth/signup', {
    method: 'POST',
    body: { storeName: 'Duplicate Alpha', email: emailA.toUpperCase(), password: 'TestPassword123!' },
  });
  assert.equal(dup.status, 409);
  assert.match(dup.data.error, /email already exists/i);

  const emailB = `store-b-${RUN_ID.toLowerCase()}@example.test`;
  const signupB = await api('/api/auth/signup', {
    method: 'POST',
    body: { storeName: 'Beta Apparel', email: emailB, password: 'TestPassword456!' },
  });
  assert.equal(signupB.status, 201);
  storeBCookie = signupB.sessionCookie;
  storeBInfo = signupB.data.store;
  createdStoreIds.push(storeBInfo.id);
});

test('login, /api/auth/me, and logout work as expected', async () => {
  const me = await api('/api/auth/me', { cookie: storeACookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.store.id, storeAInfo.id);

  const badPass = await api('/api/auth/login', {
    method: 'POST',
    body: { email: storeAInfo.email, password: 'wrong-password' },
  });
  const badEmail = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'nobody@example.test', password: 'wrong-password' },
  });
  assert.equal(badPass.status, 401);
  assert.equal(badEmail.status, 401);
  assert.equal(badPass.data.error, badEmail.data.error);

  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { email: storeAInfo.email, password: 'TestPassword123!' },
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.store.id, storeAInfo.id);
  storeACookie = login.sessionCookie;

  const logout = await api('/api/auth/logout', { method: 'POST', cookie: storeBCookie });
  assert.equal(logout.status, 200);
  assert.match(logout.setCookie, /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
});

test('POST /api/orders creates COD and PREPAID orders, masks phone, validates errors', async () => {
  const cod = await createOrder(storeACookie, 'cod-1');
  assert.equal(cod.status, 201);
  assert.equal(cod.data.score, 20);
  assert.equal(cod.data.phone, undefined);
  assert.equal(cod.data.storeId, undefined);
  assert.equal(cod.data.phoneMasked, 'XXXXXX0001');

  const prepaid = await createOrder(storeACookie, 'prepaid-1', { payment: 'prepaid', amount: 4500 });
  assert.equal(prepaid.status, 201);
  assert.equal(prepaid.data.payment, 'PREPAID');
  assert.equal(prepaid.data.score, 0);

  const badPin = await createOrder(storeACookie, 'bad-pin', { pincode: '000111' });
  assert.equal(badPin.status, 201);
  assert.equal(badPin.data.score, 45);
  assert.ok(badPin.data.reasons.includes('Invalid pincode'));

  assert.equal((await createOrder(storeACookie, 'bad-addr', { address: '   ' })).status, 400);
  assert.equal((await createOrder(storeACookie, 'bad-phone', { phone: '123' })).status, 400);
  assert.equal((await createOrder(storeACookie, 'obj-phone', { phone: { $ne: '' } })).status, 400);
  assert.equal((await createOrder(storeACookie, 'bad-amt', { amount: 0 })).status, 400);
  assert.equal((await createOrder(storeACookie, 'bad-pay', { payment: 'UPI' })).status, 400);
  assert.equal((await api('/api/orders', { method: 'POST', cookie: storeACookie, rawBody: '{bad' })).status, 400);
});

test('stores are isolated: same orderId allowed across stores, orders and history do not leak', async () => {
  const sharedId = `${RUN_ID}-SHARED-1`;
  const orderA = await api('/api/orders', {
    method: 'POST',
    cookie: storeACookie,
    body: makeOrderPayload('x', { orderId: sharedId, phone: '+91 90000-00099' }),
  });
  assert.equal(orderA.status, 201);
  createdOrderIds.push(orderA.data._id);

  // Duplicate orderId in SAME store -> 409.
  const dupA = await api('/api/orders', {
    method: 'POST',
    cookie: storeACookie,
    body: makeOrderPayload('x', { orderId: sharedId }),
  });
  assert.equal(dupA.status, 409);

  // Same orderId in DIFFERENT store -> 201!
  const orderB = await api('/api/orders', {
    method: 'POST',
    cookie: storeBCookie,
    body: makeOrderPayload('x', { orderId: sharedId, phone: '9000000099' }),
  });
  assert.equal(orderB.status, 201);
  createdOrderIds.push(orderB.data._id);

  // Mark Store A's order refused.
  const refuseA = await api(`/api/orders/${orderA.data._id}`, {
    method: 'PATCH',
    cookie: storeACookie,
    body: { status: 'refused' },
  });
  assert.equal(refuseA.status, 200);

  // Store B cannot patch Store A's order (404, no existence leak).
  const crossPatch = await api(`/api/orders/${orderA.data._id}`, {
    method: 'PATCH',
    cookie: storeBCookie,
    body: { status: 'delivered' },
  });
  assert.equal(crossPatch.status, 404);

  // Same customer phone in Store A scores high (60), in Store B still scores low (20)!
  const followUpA = await createOrder(storeACookie, 'hist-a-2', { phone: '09000000099' });
  assert.equal(followUpA.status, 201);
  assert.equal(followUpA.data.score, 60);
  assert.equal(followUpA.data.level, 'high');

  const followUpB = await createOrder(storeBCookie, 'hist-b-2', { phone: '9000000099' });
  assert.equal(followUpB.status, 201);
  assert.equal(followUpB.data.score, 20);
  assert.equal(followUpB.data.level, 'low');

  // Store B's list contains only Store B's orders.
  const listB = await api('/api/orders', { cookie: storeBCookie });
  assert.equal(listB.status, 200);
  assert.equal(listB.data.length, 2);
  assert.ok(listB.data.every(o => o._id !== orderA.data._id));

  // Verify delivered discount still works within Store A.
  await api(`/api/orders/${followUpA.data._id}`, {
    method: 'PATCH',
    cookie: storeACookie,
    body: { status: 'delivered' },
  });
  const followUpA3 = await createOrder(storeACookie, 'hist-a-3', { phone: '9000000099' });
  assert.equal(followUpA3.data.score, 45);
  assert.equal(followUpA3.data.level, 'medium');
});

test('PATCH and GET validate inputs cleanly', async () => {
  assert.equal((await api('/api/orders?status=bogus', { cookie: storeACookie })).status, 400);
  assert.equal((await api('/api/orders?level=extreme', { cookie: storeACookie })).status, 400);
  assert.equal((await api('/api/orders/not-an-id', { method: 'PATCH', cookie: storeACookie, body: { status: 'delivered' } })).status, 400);
  assert.equal((await api('/api/orders/000000000000000000000001', { method: 'PATCH', cookie: storeACookie, body: {} })).status, 400);
  assert.equal((await api('/api/orders/000000000000000000000001', { method: 'PATCH', cookie: storeACookie, body: { status: 'shipped' } })).status, 400);
  assert.equal((await api('/api/does-not-exist', { cookie: storeACookie })).status, 404);
});

test('CSV import validates auth/mapping, handles duplicates & bad rows, and scores point-in-time', async () => {
  const mapping = {
    orderId: 'Order ID',
    orderedAt: 'Date',
    phone: 'Mobile',
    address: 'Address',
    pincode: 'PIN',
    amount: 'Amount',
    payment: 'Payment',
    status: 'Status',
    product: 'Product',
  };

  assert.equal((await api('/api/orders/import', { method: 'POST', body: { csvText: 'a,b\n1,2', mapping } })).status, 401);
  assert.equal((await api('/api/orders/import', { method: 'POST', cookie: storeACookie, body: { csvText: 'Order ID\n1', mapping: { orderId: 'Order ID' } } })).status, 400);

  // Already-in-DB order for duplicate check (same orderId as Store A's cod-1).
  const existingId = `${RUN_ID}-cod-1`;
  // Synthetic phone strictly for this CSV test so it doesn't collide with earlier tests.
  const csvPhone = '9000000777';
  const csvText = [
    'Order ID,Date,Mobile,Address,PIN,Amount,Payment,Status,Product',
    // Row 2: latest order (2026-01-10) placed BEFORE row 3 in CSV — must see row 3's refusal (score 60)
    `${RUN_ID}-CSV-3,2026-01-10,${csvPhone},"12, Second Floor, Main Market Road, Delhi",110001,999,COD,delivered,Kurta`,
    // Row 3: earliest order (2026-01-01) refused — must NOT see future orders (score 20!)
    `${RUN_ID}-CSV-1,01/01/2026,+91 90000-00777,"12, Second Floor, Main Market Road, Delhi",110001,999,COD,rto,Kurta`,
    // Row 4: middle order (2026-01-05) pending — must see row 3's refusal (score 60), NOT row 2's delivery!
    `${RUN_ID}-CSV-2,2026-01-05,0${csvPhone},"12, Second Floor, Main Market Road, Delhi",110001,999,COD,pending,Shirt`,
    // Row 5: duplicate inside CSV
    `${RUN_ID}-CSV-1,2026-01-12,${csvPhone},"12, Second Floor, Main Market Road, Delhi",110001,999,COD,pending,Kurta`,
    // Row 6: duplicate already in DB
    `${existingId},2026-01-12,${csvPhone},"12, Second Floor, Main Market Road, Delhi",110001,999,COD,pending,Kurta`,
    // Row 7: invalid phone (raw phone must NOT appear in rejectedRows!)
    `${RUN_ID}-CSV-BAD-PHONE,2026-01-13,123,"12, Second Floor, Main Market Road, Delhi",110001,999,COD,pending,Case`,
    // Row 8: invalid amount
    `${RUN_ID}-CSV-BAD-AMT,2026-01-13,9000000888,"12, Second Floor, Main Market Road, Delhi",110001,0,COD,pending,Case`,
    // Row 9: invalid date (31 Feb)
    `${RUN_ID}-CSV-BAD-DATE,31/02/2026,9000000888,"12, Second Floor, Main Market Road, Delhi",110001,999,COD,pending,Case`,
  ].join('\n');

  const res = await api('/api/orders/import', {
    method: 'POST',
    cookie: storeACookie,
    body: { csvText, mapping },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.totalRows, 8);
  assert.equal(res.data.imported, 3);
  assert.equal(res.data.duplicates, 2);
  assert.equal(res.data.rejected, 5);
  assert.equal(res.data.rejectedRows.length, 5);
  assert.deepEqual(res.data.rejectedRows.map(r => r.row), [5, 6, 7, 8, 9]);
  assert.ok(!JSON.stringify(res.data.rejectedRows).includes(csvPhone));

  const importedDocs = await Order.find({
    storeId: storeAInfo.id,
    orderId: { $in: [`${RUN_ID}-CSV-1`, `${RUN_ID}-CSV-2`, `${RUN_ID}-CSV-3`] },
  }).lean();
  createdOrderIds.push(...importedDocs.map(d => d._id));
  const byId = Object.fromEntries(importedDocs.map(d => [d.orderId, d]));

  assert.equal(byId[`${RUN_ID}-CSV-1`].score, 20);
  assert.equal(byId[`${RUN_ID}-CSV-1`].status, 'refused');
  assert.equal(byId[`${RUN_ID}-CSV-1`].source, 'csv');
  assert.equal(byId[`${RUN_ID}-CSV-1`].product, 'Kurta');
  assert.equal(byId[`${RUN_ID}-CSV-2`].score, 60);
  assert.equal(byId[`${RUN_ID}-CSV-2`].level, 'high');
  assert.equal(byId[`${RUN_ID}-CSV-3`].score, 60);
  assert.equal(byId[`${RUN_ID}-CSV-3`].status, 'delivered');

  // Verify Store B can import the SAME orderId and does NOT inherit Store A's refused history.
  const csvB = [
    'Order ID,Date,Mobile,Address,PIN,Amount,Payment,Status,Product',
    `${RUN_ID}-CSV-1,2026-01-15,${csvPhone},"12, Second Floor, Main Market Road, Delhi",110001,999,COD,pending,Kurta`,
  ].join('\n');
  const resB = await api('/api/orders/import', {
    method: 'POST',
    cookie: storeBCookie,
    body: { csvText: csvB, mapping },
  });
  assert.equal(resB.status, 200);
  assert.equal(resB.data.imported, 1);
  const storeBDoc = await Order.findOne({ storeId: storeBInfo.id, orderId: `${RUN_ID}-CSV-1` }).lean();
  createdOrderIds.push(storeBDoc._id);
  assert.equal(storeBDoc.score, 20);
  assert.equal(storeBDoc.level, 'low');

  // Verify Store A importing a later order (2026-02-01) sees BOTH CSV-1 (refused) and CSV-3 (delivered): 20+40-15=45.
  const csvLater = [
    'Order ID,Date,Mobile,Address,PIN,Amount,Payment,Status,Product',
    `${RUN_ID}-CSV-4,2026-02-01,${csvPhone},"12, Second Floor, Main Market Road, Delhi",110001,999,COD,pending,Kurta`,
    // Earlier order (2025-12-01) must NOT see any 2026 orders: score 20!
    `${RUN_ID}-CSV-0,2025-12-01,${csvPhone},"12, Second Floor, Main Market Road, Delhi",110001,999,COD,pending,Kurta`,
  ].join('\n');
  const resLater = await api('/api/orders/import', {
    method: 'POST',
    cookie: storeACookie,
    body: { csvText: csvLater, mapping },
  });
  assert.equal(resLater.status, 200);
  assert.equal(resLater.data.imported, 2);
  const laterDocs = await Order.find({
    storeId: storeAInfo.id,
    orderId: { $in: [`${RUN_ID}-CSV-0`, `${RUN_ID}-CSV-4`] },
  }).lean();
  createdOrderIds.push(...laterDocs.map(d => d._id));
  const laterById = Object.fromEntries(laterDocs.map(d => [d.orderId, d]));
  assert.equal(laterById[`${RUN_ID}-CSV-0`].score, 20);
  assert.equal(laterById[`${RUN_ID}-CSV-4`].score, 45);
});

test('GET /api/analytics returns store-scoped pincode/product return rates and exact backtest', async () => {
  assert.equal((await api('/api/analytics')).status, 401);
  assert.equal((await api('/api/analytics?threshold=101', { cookie: storeACookie })).status, 400);
  assert.equal((await api('/api/analytics?threshold=35.5', { cookie: storeACookie })).status, 400);
  assert.equal((await api('/api/analytics?threshold=abc', { cookie: storeACookie })).status, 400);
  assert.equal((await api('/api/analytics?payment=UPI', { cookie: storeACookie })).status, 400);

  // Create a dedicated Store C so exact counts are independent of earlier tests.
  const signupC = await api('/api/auth/signup', {
    method: 'POST',
    body: {
      storeName: 'Gamma Analytics',
      email: `store-c-${RUN_ID.toLowerCase()}@example.test`,
      password: 'TestPassword789!',
    },
  });
  assert.equal(signupC.status, 201);
  const storeCCookie = signupC.sessionCookie;
  createdStoreIds.push(signupC.data.store.id);

  // Empty store returns null rates (never invents 0%).
  const emptyRes = await api('/api/analytics', { cookie: storeCCookie });
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.data.summary.totalOrders, 0);
  assert.equal(emptyRes.data.summary.returnRate, null);
  assert.equal(emptyRes.data.backtest.precision, null);
  assert.equal(emptyRes.data.backtest.recall, null);

  // Import 5 synthetic orders:
  // 1) score 20, refused (missed at 60 and 35)       — 110001, Kurta, COD
  // 2) score 45, refused (missed at 60, caught at 35) — 800001, Earbuds, COD (bad pincode)
  // 3) score 60, refused (caught at 60 & 35)          — 800001, Earbuds, COD (high value + bad pin)
  // 4) score 60, delivered (false alarm at 60 & 35)   — 110001, (unspecified), COD (high value + bad pin? no: addr short + high value + COD = 55; use 800001 for 60!)
  // 5) score 0, delivered (passed, PREPAID)           — 560038, Wallet, PREPAID
  const csv = [
    'Order ID,Date,Mobile,Address,PIN,Amount,Payment,Status,Product',
    `${RUN_ID}-AN-1,2026-01-01,9000011101,"12, Second Floor, Main Market Road, Delhi",110001,999,COD,refused,Kurta`,
    `${RUN_ID}-AN-2,2026-01-02,9000011102,"12, Second Floor, Main Market Road, Delhi",000111,999,COD,refused,Earbuds`,
    `${RUN_ID}-AN-3,2026-01-03,9000011103,"12, Second Floor, Main Market Road, Delhi",000111,2500,COD,refused,Earbuds`,
    `${RUN_ID}-AN-4,2026-01-04,9000011104,"12, Second Floor, Main Market Road, Delhi",000111,2500,COD,delivered,`,
    `${RUN_ID}-AN-5,2026-01-05,9000011105,"45 MG Road, Indiranagar, Bengaluru",560038,3000,PREPAID,delivered,Wallet`,
    `${RUN_ID}-AN-6,2026-01-06,9000011106,"45 MG Road, Indiranagar, Bengaluru",560038,999,COD,pending,Wallet`,
  ].join('\n');
  const imp = await api('/api/orders/import', {
    method: 'POST',
    cookie: storeCCookie,
    body: {
      csvText: csv,
      mapping: {
        orderId: 'Order ID', orderedAt: 'Date', phone: 'Mobile', address: 'Address',
        pincode: 'PIN', amount: 'Amount', payment: 'Payment', status: 'Status', product: 'Product',
      },
    },
  });
  assert.equal(imp.status, 200);
  assert.equal(imp.data.imported, 6);
  const cDocs = await Order.find({ storeId: signupC.data.store.id }, { _id: 1 }).lean();
  createdOrderIds.push(...cDocs.map(d => d._id));

  // Threshold 60 (default): AN-3 (refused) & AN-4 (delivered) flagged; AN-1 & AN-2 missed refusals; AN-5 passed.
  const r60 = await api('/api/analytics?threshold=60', { cookie: storeCCookie });
  assert.equal(r60.status, 200);
  assert.deepEqual(r60.data.summary, {
    totalOrders: 6, pending: 1, completed: 5, delivered: 2, refused: 3, returnRate: 60,
  });
  assert.equal(r60.data.backtest.completed, 5);
  assert.equal(r60.data.backtest.flaggedAndRefused, 1);
  assert.equal(r60.data.backtest.flaggedButDelivered, 1);
  assert.equal(r60.data.backtest.missedRefusals, 2);
  assert.equal(r60.data.backtest.passedAndDelivered, 1);
  assert.equal(r60.data.backtest.precision, 50); // 1/2
  assert.equal(r60.data.backtest.recall, 33.3); // 1/3
  assert.equal(r60.data.backtest.smallSampleWarning, true);

  // Verify pincode & product grouping.
  const pin000 = r60.data.byPincode.find(p => p.pincode === '000111');
  assert.equal(pin000.completed, 3);
  assert.equal(pin000.refused, 2);
  assert.equal(pin000.returnRate, 66.7);

  const earbuds = r60.data.byProduct.find(p => p.product === 'Earbuds');
  assert.equal(earbuds.completed, 2);
  assert.equal(earbuds.refused, 2);
  assert.equal(earbuds.returnRate, 100);

  const unspec = r60.data.byProduct.find(p => p.product === '(unspecified)');
  assert.equal(unspec.delivered, 1);
  assert.equal(unspec.returnRate, 0);

  // Threshold 35 catches AN-2 too!
  const r35 = await api('/api/analytics?threshold=35&payment=COD', { cookie: storeCCookie });
  assert.equal(r35.status, 200);
  assert.equal(r35.data.summary.totalOrders, 5); // excludes PREPAID AN-5
  assert.equal(r35.data.backtest.completed, 4);
  assert.equal(r35.data.backtest.flaggedAndRefused, 2);
  assert.equal(r35.data.backtest.missedRefusals, 1);
  assert.equal(r35.data.backtest.passedAndDelivered, 0);
  assert.equal(r35.data.backtest.recall, 66.7); // 2/3

  // Ensure Store B's analytics do NOT leak Store C's orders.
  const rB = await api('/api/analytics', { cookie: storeBCookie });
  assert.equal(rB.data.byPincode.find(p => p.pincode === '000111'), undefined);
});

test('webhook enforces HMAC signature, replay window, and idempotency, and queues COD jobs with retries', async () => {
  // Store A rotates webhook secret; GET settings never reveals plaintext secret.
  const rotateA = await api('/api/webhook/secret/rotate', { method: 'POST', cookie: storeACookie });
  assert.equal(rotateA.status, 200);
  assert.ok(rotateA.data.secret && rotateA.data.secret.length >= 64);
  const settingsA = await api('/api/webhook/settings', { cookie: storeACookie });
  assert.equal(settingsA.status, 200);
  assert.equal(settingsA.data.configured, true);
  assert.equal(settingsA.data.secret, undefined);

  const rotateB = await api('/api/webhook/secret/rotate', { method: 'POST', cookie: storeBCookie });
  assert.equal(rotateB.status, 200);

  const sendSigned = (storeId, secret, payload, { eventId, tsOffset = 0, sigOverride, rawOverride } = {}) => {
    const rawBody = rawOverride ?? JSON.stringify(payload);
    const ts = String(Math.floor(Date.now() / 1000) + tsOffset);
    const sig = sigOverride ?? signWebhookPayload({ rawBody, timestamp: ts, secret });
    const headers = {
      'Content-Type': 'application/json',
      'X-RTO-Timestamp': ts,
      'X-RTO-Signature': sig,
    };
    if (eventId) headers['X-Idempotency-Key'] = eventId;
    return api(`/api/webhooks/orders/${storeId}`, { method: 'POST', rawBody, headers });
  };

  // High-risk COD webhook payload (COD 20 + high value 15 + bad pin 25 = 60 -> high!).
  const highRiskPayload = {
    orderId: `${RUN_ID}-WH-HIGH-1`,
    phone: '+91 90000-55555',
    address: '12, Second Floor, Main Market Road, Delhi',
    pincode: '000999',
    amount: 2500,
    payment: 'COD',
    product: 'Watch',
  };

  // Auth/signature checks: wrong secret (Store B), bad signature, tampered body, stale timestamp.
  assert.equal((await sendSigned(storeAInfo.id, rotateB.data.secret, highRiskPayload, { eventId: 'evt-bad-store' })).status, 401);
  assert.equal((await sendSigned(storeAInfo.id, rotateA.data.secret, highRiskPayload, { eventId: 'evt-bad-sig', sigOverride: '0'.repeat(64) })).status, 401);
  assert.equal((await sendSigned(storeAInfo.id, rotateA.data.secret, highRiskPayload, { eventId: 'evt-stale', tsOffset: -600 })).status, 401);
  const tamperedRaw = JSON.stringify({ ...highRiskPayload, amount: 1 });
  const goodTs = String(Math.floor(Date.now() / 1000));
  const origSig = signWebhookPayload({ rawBody: JSON.stringify(highRiskPayload), timestamp: goodTs, secret: rotateA.data.secret });
  assert.equal((await api(`/api/webhooks/orders/${storeAInfo.id}`, {
    method: 'POST',
    rawBody: tamperedRaw,
    headers: { 'Content-Type': 'application/json', 'X-RTO-Timestamp': goodTs, 'X-RTO-Signature': origSig, 'X-Idempotency-Key': 'evt-tamper' },
  })).status, 401);

  // Missing idempotency key -> 400.
  assert.equal((await sendSigned(storeAInfo.id, rotateA.data.secret, highRiskPayload)).status, 400);

  // Valid signed webhook creates order + queues 1 COD confirmation job.
  const ok1 = await sendSigned(storeAInfo.id, rotateA.data.secret, highRiskPayload, { eventId: `${RUN_ID}-evt-1` });
  assert.equal(ok1.status, 201);
  assert.equal(ok1.data.duplicate, false);
  assert.equal(ok1.data.order.source, 'webhook');
  assert.equal(ok1.data.order.score, 60);
  assert.equal(ok1.data.order.phone, undefined);
  assert.equal(ok1.data.jobEnqueued, true);
  createdOrderIds.push(ok1.data.order._id);

  // Replaying same idempotency key returns 200 duplicate:true and creates no extra order/job.
  const dup1 = await sendSigned(storeAInfo.id, rotateA.data.secret, highRiskPayload, { eventId: `${RUN_ID}-evt-1` });
  assert.equal(dup1.status, 200);
  assert.equal(dup1.data.duplicate, true);
  assert.equal(await Job.countDocuments({ orderRef: ok1.data.order._id }), 1);

  // Low-risk PREPAID webhook order does NOT enqueue a COD confirmation job.
  const prepaidWh = await sendSigned(
    storeAInfo.id,
    rotateA.data.secret,
    { ...highRiskPayload, orderId: `${RUN_ID}-WH-PREPAID`, payment: 'PREPAID' },
    { eventId: `${RUN_ID}-evt-prepaid` },
  );
  assert.equal(prepaidWh.status, 201);
  assert.equal(prepaidWh.data.jobEnqueued, false);
  createdOrderIds.push(prepaidWh.data.order._id);

  // Worker retry test: fail twice with backoff, succeed on attempt 3; verify masked phone sent to provider.
  let calls = 0;
  let seenPhoneMasked = '';
  const flakyProvider = {
    async sendCodConfirmation({ phoneMasked }) {
      calls++;
      seenPhoneMasked = phoneMasked;
      if (calls < 3) throw new Error('Simulated timeout');
      return { messageId: 'mock_test_ok' };
    },
  };

  // Run scoped strictly to Store A so we only process this store's jobs.
  const targetJob = await Job.findOne({ orderRef: ok1.data.order._id });
  assert.ok(targetJob);
  // Push any unrelated Store A jobs temporarily out of the way by targeting just after checking count:
  await Job.updateMany(
    { storeId: storeAInfo.id, _id: { $ne: targetJob._id }, status: 'queued' },
    { $set: { nextRunAt: new Date(Date.now() + 3600_000) } },
  );

  const t0 = new Date();
  const a1 = await processNextJob({ provider: flakyProvider, now: t0, backoffBaseMs: 1000, storeId: storeAInfo.id });
  assert.equal(a1.status, 'queued');
  assert.equal(a1.attempts, 1);
  assert.equal(a1.nextRunAt.getTime() - t0.getTime(), 1000);
  assert.match(a1.lastError, /Simulated timeout/);

  // Before backoff elapses, worker must NOT claim it again.
  assert.equal(await processNextJob({ provider: flakyProvider, now: new Date(t0.getTime() + 500), backoffBaseMs: 1000, storeId: storeAInfo.id }), null);

  const t1 = new Date(t0.getTime() + 1000);
  const a2 = await processNextJob({ provider: flakyProvider, now: t1, backoffBaseMs: 1000, storeId: storeAInfo.id });
  assert.equal(a2.status, 'queued');
  assert.equal(a2.attempts, 2);
  assert.equal(a2.nextRunAt.getTime() - t1.getTime(), 2000);

  const t2 = new Date(t1.getTime() + 2000);
  const a3 = await processNextJob({ provider: flakyProvider, now: t2, backoffBaseMs: 1000, storeId: storeAInfo.id });
  assert.equal(a3.status, 'sent');
  assert.equal(a3.attempts, 3);
  assert.equal(a3.providerMessageId, 'mock_test_ok');
  assert.equal(seenPhoneMasked, 'XXXXXX5555');

  // Dead job + retry endpoint test (Store B cannot retry Store A's job -> 404).
  const wh2 = await sendSigned(
    storeAInfo.id,
    rotateA.data.secret,
    { ...highRiskPayload, orderId: `${RUN_ID}-WH-DEAD` },
    { eventId: `${RUN_ID}-evt-dead` },
  );
  assert.equal(wh2.status, 201);
  createdOrderIds.push(wh2.data.order._id);
  const alwaysFail = { async sendCodConfirmation() { throw new Error('Provider down'); } };
  let stepTime = new Date();
  for (let i = 0; i < 3; i++) {
    const j = await processNextJob({ provider: alwaysFail, now: stepTime, backoffBaseMs: 100, storeId: storeAInfo.id });
    if (i < 2) stepTime = new Date(j.nextRunAt.getTime());
    else assert.equal(j.status, 'dead');
  }
  const deadJob = await Job.findOne({ orderRef: wh2.data.order._id }).lean();
  assert.equal(deadJob.status, 'dead');

  assert.equal((await api(`/api/jobs/${deadJob._id}/retry`, { method: 'POST', cookie: storeBCookie })).status, 404);
  const retried = await api(`/api/jobs/${deadJob._id}/retry`, { method: 'POST', cookie: storeACookie });
  assert.equal(retried.status, 200);
  assert.equal(retried.data.status, 'queued');
  assert.equal(retried.data.attempts, 0);

  // Store B's jobs list never reveals Store A's jobs.
  const jobsB = await api('/api/jobs', { cookie: storeBCookie });
  assert.equal(jobsB.status, 200);
  assert.ok(jobsB.data.every(j => j.orderId !== highRiskPayload.orderId));
});

test('reclaimStaleJobs recovers orphaned processing jobs and marks exhausted ones dead', async () => {
  const mkHighCod = async suffix => {
    const res = await createOrder(storeACookie, suffix, { pincode: '000999', amount: 2500, payment: 'COD' });
    assert.equal(res.status, 201);
    return Job.findOne({ orderRef: res.data._id });
  };

  const now = new Date();
  const staleTime = new Date(now.getTime() - 120_000);
  const freshTime = new Date(now.getTime() - 5_000);

  const staleRetryable = await mkHighCod('stale-retry');
  const staleExhausted = await mkHighCod('stale-dead');
  const freshActive = await mkHighCod('fresh-active');

  await Job.findByIdAndUpdate(staleRetryable._id, {
    $set: { status: 'processing', attempts: 1, maxAttempts: 3, lockedAt: staleTime },
  });
  await Job.findByIdAndUpdate(staleExhausted._id, {
    $set: { status: 'processing', attempts: 3, maxAttempts: 3, lockedAt: staleTime },
  });
  await Job.findByIdAndUpdate(freshActive._id, {
    $set: { status: 'processing', attempts: 1, maxAttempts: 3, lockedAt: freshTime },
  });

  const recovered = await reclaimStaleJobs({ now, lockTimeoutMs: 60_000, storeId: storeAInfo.id });
  assert.equal(recovered.requeued, 1);
  assert.equal(recovered.markedDead, 1);

  const retryDoc = await Job.findById(staleRetryable._id).lean();
  const deadDoc = await Job.findById(staleExhausted._id).lean();
  const freshDoc = await Job.findById(freshActive._id).lean();

  assert.equal(retryDoc.status, 'queued');
  assert.equal(retryDoc.lockedAt, null);
  assert.match(retryDoc.lastError, /stale processing/i);

  assert.equal(deadDoc.status, 'dead');
  assert.equal(deadDoc.lockedAt, null);
  assert.match(deadDoc.lastError, /max attempts/i);

  assert.equal(freshDoc.status, 'processing');

  // Reclaimed job can now be processed cleanly to "sent".
  await Job.updateMany(
    { storeId: storeAInfo.id, _id: { $ne: staleRetryable._id }, status: 'queued' },
    { $set: { nextRunAt: new Date(now.getTime() + 3600_000) } },
  );
  const done = await processNextJob({
    provider: { async sendCodConfirmation() { return { messageId: 'mock_recovered' }; } },
    now,
    storeId: storeAInfo.id,
  });
  assert.equal(String(done._id), String(staleRetryable._id));
  assert.equal(done.status, 'sent');
  assert.equal(done.lockedAt, null);
  assert.equal(done.providerMessageId, 'mock_recovered');
});
