import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from './rateLimit.js';

function mockReq(ip) {
  return { ip };
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(k, v) { this.headers[k] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

test('rate limiter allows up to max requests, returns 429 with Retry-After, and isolates IPs', () => {
  const limiter = createRateLimiter({ windowMs: 10_000, max: 2 });
  let passed = 0;
  const next = () => { passed++; };

  limiter(mockReq('1.1.1.1'), mockRes(), next);
  limiter(mockReq('1.1.1.1'), mockRes(), next);
  assert.equal(passed, 2);

  const blockedRes = mockRes();
  limiter(mockReq('1.1.1.1'), blockedRes, next);
  assert.equal(passed, 2);
  assert.equal(blockedRes.statusCode, 429);
  assert.ok(Number(blockedRes.headers['Retry-After']) >= 1);

  // Separate IP is unaffected.
  limiter(mockReq('2.2.2.2'), mockRes(), next);
  assert.equal(passed, 3);
});
