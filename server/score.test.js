import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreOrder } from './score.js';

const base = {
  payment: 'COD',
  amount: 999,
  pincode: '110001',
  address: '12, Second Floor, Main Market Road, Delhi',
};

test('prepaid is low risk with score 0', () => {
  const r = scoreOrder({ ...base, payment: 'PREPAID' }, { refused: 5, delivered: 0 });
  assert.equal(r.score, 0);
  assert.equal(r.level, 'low');
});

test('plain valid COD order is low risk (20)', () => {
  const r = scoreOrder(base);
  assert.equal(r.score, 20);
  assert.equal(r.level, 'low');
});

test('past refusal is high risk (60)', () => {
  const r = scoreOrder(base, { refused: 1, delivered: 0 });
  assert.equal(r.score, 60);
  assert.equal(r.level, 'high');
  assert.ok(r.reasons.some(x => x.includes('1 earlier refused')));
});

test('delivered history lowers score by 15', () => {
  const r = scoreOrder(base, { refused: 0, delivered: 2 });
  assert.equal(r.score, 5);
  assert.equal(r.level, 'low');
});

test('high amount boundary: 2000 is not flagged, 2001 adds 15 (medium)', () => {
  assert.equal(scoreOrder({ ...base, amount: 2000 }).score, 20);
  const r = scoreOrder({ ...base, amount: 2001 });
  assert.equal(r.score, 35);
  assert.equal(r.level, 'medium');
});

test('short or whitespace-only address adds 20', () => {
  const r = scoreOrder({ ...base, address: '   near temple   ' });
  assert.equal(r.score, 40);
  assert.equal(r.level, 'medium');
});

test('invalid pincode adds 25', () => {
  const r = scoreOrder({ ...base, pincode: '011001' });
  assert.equal(r.score, 45);
  assert.equal(r.level, 'medium');
});

test('score is clamped to max 100', () => {
  const r = scoreOrder(
    { payment: 'COD', amount: 5000, pincode: 'bad', address: 'x' },
    { refused: 2, delivered: 0 },
  );
  assert.equal(r.score, 100);
  assert.equal(r.level, 'high');
});

test('handles missing/non-string address safely without throwing', () => {
  const r = scoreOrder({ payment: 'COD', amount: 500, pincode: '110001' });
  assert.equal(r.score, 40);
  assert.equal(r.level, 'medium');
});
