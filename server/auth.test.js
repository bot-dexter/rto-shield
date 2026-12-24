import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, parseCookies, signToken, verifyPassword, verifyToken } from './auth.js';

const SECRET = 'test-secret-key-that-is-at-least-32-bytes-long';

test('hashPassword and verifyPassword use random salts and match correctly', async () => {
  const hash1 = await hashPassword('CorrectHorseBattery');
  const hash2 = await hashPassword('CorrectHorseBattery');
  assert.notEqual(hash1, hash2);
  assert.equal(await verifyPassword('CorrectHorseBattery', hash1), true);
  assert.equal(await verifyPassword('WrongPassword', hash1), false);
  assert.equal(await verifyPassword('CorrectHorseBattery', 'malformed-hash'), false);
});

test('signToken and verifyToken accept valid token and reject tampering/wrong secret/expiry', () => {
  const token = signToken({ sub: 'store123' }, SECRET, 60);
  const payload = verifyToken(token, SECRET);
  assert.equal(payload.sub, 'store123');

  assert.equal(verifyToken(token, 'another-secret-that-is-at-least-32-bytes'), null);

  const [h, b, s] = token.split('.');
  const forgedBody = Buffer.from(JSON.stringify({ sub: 'admin', exp: payload.exp })).toString('base64url');
  assert.equal(verifyToken(`${h}.${forgedBody}.${s}`, SECRET), null);

  const expired = signToken({ sub: 'store123' }, SECRET, -1);
  assert.equal(verifyToken(expired, SECRET), null);

  const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  assert.equal(verifyToken(`${noneHeader}.${b}.`, SECRET), null);
});

test('parseCookies parses session cookie safely', () => {
  const cookies = parseCookies('foo=bar; rto_session=abc.def.ghi; note=hello%20world');
  assert.equal(cookies.foo, 'bar');
  assert.equal(cookies.rto_session, 'abc.def.ghi');
  assert.equal(cookies.note, 'hello world');
  assert.deepEqual(parseCookies(''), {});
});
