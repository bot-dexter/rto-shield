import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { Order } from './models/Order.js';

// Synthetic test data only; never connects to production or deletes unrelated data.
const TEST_MONGO_URL = process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27017/rto_shield_test';
const RUN_ID = `TEST-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const createdOrderIds = [];

let server;
let baseUrl;

before(async () => {
  await mongoose.connect(TEST_MONGO_URL);
  await Order.init();
  const app = createApp();
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (createdOrderIds.length > 0) {
    await Order.deleteMany({ orderId: { $in: createdOrderIds } });
  }
  await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
});

async function api(path, { method = 'GET', body, rawBody, headers = {} } = {}) {
  const opts = { method, headers: { ...headers } };
  if (rawBody !== undefined) {
    opts.body = rawBody;
    if (!opts.headers['Content-Type']) opts.headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    opts.body = JSON.stringify(body);
    opts.headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, opts);
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function makeOrder(suffix, overrides = {}) {
  const orderId = `${RUN_ID}-${suffix}`;
  createdOrderIds.push(orderId);
  return {
    orderId,
    phone: '9000000001',
    address: '12, Second Floor, Main Market Road, Delhi',
    pincode: '110001',
    amount: 999,
    payment: 'COD',
    ...overrides,
  };
}

test('GET /api/health reports database connected', async () => {
  const { status, data } = await api('/api/health');
  assert.equal(status, 200);
  assert.deepEqual(data, { status: 'ok', db: 'connected' });
});

test('POST /api/orders creates COD order and masks phone', async () => {
  const payload = makeOrder('cod-1');
  const { status, data } = await api('/api/orders', { method: 'POST', body: payload });
  assert.equal(status, 201);
  assert.equal(data.orderId, payload.orderId);
  assert.equal(data.score, 20);
  assert.equal(data.level, 'low');
  assert.equal(data.phone, undefined);
  assert.equal(data.phoneMasked, 'XXXXXX0001');
});

test('POST /api/orders creates PREPAID order with score 0', async () => {
  const payload = makeOrder('prepaid-1', { payment: 'prepaid', amount: 4500 });
  const { status, data } = await api('/api/orders', { method: 'POST', body: payload });
  assert.equal(status, 201);
  assert.equal(data.payment, 'PREPAID');
  assert.equal(data.score, 0);
  assert.equal(data.level, 'low');
});

test('POST /api/orders rejects duplicate orderId with 409', async () => {
  const payload = makeOrder('dup-1');
  const first = await api('/api/orders', { method: 'POST', body: payload });
  assert.equal(first.status, 201);
  const second = await api('/api/orders', { method: 'POST', body: payload });
  assert.equal(second.status, 409);
  assert.match(second.data.error, /already exists/i);
});

test('POST /api/orders validates whitespace, phone, amount, payment, and malformed JSON', async () => {
  assert.equal((await api('/api/orders', { method: 'POST', body: makeOrder('bad-addr', { address: '   ' }) })).status, 400);
  assert.equal((await api('/api/orders', { method: 'POST', body: makeOrder('bad-phone', { phone: '123' }) })).status, 400);
  assert.equal((await api('/api/orders', { method: 'POST', body: makeOrder('obj-phone', { phone: { $ne: '' } }) })).status, 400);
  assert.equal((await api('/api/orders', { method: 'POST', body: makeOrder('bad-amt-0', { amount: 0 }) })).status, 400);
  assert.equal((await api('/api/orders', { method: 'POST', body: makeOrder('bad-amt-txt', { amount: 'abc' }) })).status, 400);
  assert.equal((await api('/api/orders', { method: 'POST', body: makeOrder('bad-pay', { payment: 'UPI' }) })).status, 400);
  assert.equal((await api('/api/orders', { method: 'POST', rawBody: '{invalid' })).status, 400);
});

test('POST /api/orders accepts invalid pincode and flags it', async () => {
  const payload = makeOrder('bad-pin', { pincode: '000111' });
  const { status, data } = await api('/api/orders', { method: 'POST', body: payload });
  assert.equal(status, 201);
  assert.equal(data.score, 45);
  assert.equal(data.level, 'medium');
  assert.ok(data.reasons.includes('Invalid pincode'));
});

test('history matches across +91/formatted phone numbers for refused and delivered', async () => {
  const phoneA = '+91 90000-00099';
  const phoneB = '09000000099';
  const first = await api('/api/orders', { method: 'POST', body: makeOrder('hist-1', { phone: phoneA }) });
  assert.equal(first.status, 201);

  const patchRefused = await api(`/api/orders/${first.data._id}`, {
    method: 'PATCH',
    body: { status: 'refused' },
  });
  assert.equal(patchRefused.status, 200);
  assert.equal(patchRefused.data.status, 'refused');

  const second = await api('/api/orders', { method: 'POST', body: makeOrder('hist-2', { phone: phoneB }) });
  assert.equal(second.status, 201);
  assert.equal(second.data.score, 60);
  assert.equal(second.data.level, 'high');

  const patchDelivered = await api(`/api/orders/${second.data._id}`, {
    method: 'PATCH',
    body: { status: 'delivered' },
  });
  assert.equal(patchDelivered.status, 200);

  const third = await api('/api/orders', { method: 'POST', body: makeOrder('hist-3', { phone: '9000000099' }) });
  assert.equal(third.status, 201);
  // 20 (COD) + 40 (1 refused) - 15 (1 delivered) = 45
  assert.equal(third.data.score, 45);
  assert.equal(third.data.level, 'medium');
});

test('GET /api/orders returns masked orders and validates filters', async () => {
  const list = await api('/api/orders');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.data));
  const ours = list.data.find(o => o.orderId === `${RUN_ID}-cod-1`);
  assert.ok(ours);
  assert.equal(ours.phone, undefined);
  assert.equal(ours.phoneMasked, 'XXXXXX0001');

  assert.equal((await api('/api/orders?level=high')).status, 200);
  assert.equal((await api('/api/orders?status=bogus')).status, 400);
  assert.equal((await api('/api/orders?level=extreme')).status, 400);
});

test('PATCH /api/orders/:id validates body, status, and ObjectId', async () => {
  assert.equal((await api('/api/orders/000000000000000000000001', { method: 'PATCH' })).status, 400);
  assert.equal((await api('/api/orders/000000000000000000000001', { method: 'PATCH', body: {} })).status, 400);
  assert.equal((await api('/api/orders/000000000000000000000001', { method: 'PATCH', body: { status: null } })).status, 400);
  assert.equal((await api('/api/orders/000000000000000000000001', { method: 'PATCH', body: { status: 'shipped' } })).status, 400);
  assert.equal((await api('/api/orders/not-an-id', { method: 'PATCH', body: { status: 'delivered' } })).status, 400);

  const missing = await api('/api/orders/000000000000000000000001', {
    method: 'PATCH',
    body: { status: 'delivered' },
  });
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.data, { error: 'Order not found' });
});

test('unknown /api route returns 404 JSON', async () => {
  const res = await api('/api/does-not-exist');
  assert.equal(res.status, 404);
  assert.deepEqual(res.data, { error: 'Not found' });
});
