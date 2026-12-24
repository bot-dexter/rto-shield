import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidPhone, maskPhone, normalizePhone } from './phone.js';

test('normalizes Indian +91, 0 prefix, spaces, and dashes', () => {
  assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
  assert.equal(normalizePhone('09876543210'), '9876543210');
  assert.equal(normalizePhone(' 98765 43210 '), '9876543210');
});

test('rejects objects and non-digit junk', () => {
  assert.equal(normalizePhone({ $ne: '' }), '');
  assert.equal(isValidPhone(normalizePhone('12345')), false);
  assert.equal(isValidPhone(normalizePhone('9876543210')), true);
});

test('masks phone numbers leaving only last 4 digits', () => {
  assert.equal(maskPhone('+91 9876543210'), 'XXXXXX3210');
  assert.equal(maskPhone('12'), '****');
});
