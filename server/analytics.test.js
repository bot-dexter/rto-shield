import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBacktest, roundRate } from './analytics.js';

test('roundRate returns null when denominator is zero and rounds to 1 decimal', () => {
  assert.equal(roundRate(0, 0), null);
  assert.equal(roundRate(2, 3), 66.7);
  assert.equal(roundRate(1, 4), 25);
});

test('buildBacktest returns null precision/recall when empty and flags small sample', () => {
  const bt = buildBacktest({}, 60);
  assert.equal(bt.completed, 0);
  assert.equal(bt.precision, null);
  assert.equal(bt.recall, null);
  assert.equal(bt.smallSampleWarning, true);
});

test('buildBacktest computes exact confusion matrix, precision, recall, and sample warning', () => {
  const bt = buildBacktest(
    { flaggedAndRefused: 3, flaggedButDelivered: 2, missedRefusals: 1, passedAndDelivered: 24 },
    60,
  );
  assert.equal(bt.completed, 30);
  assert.equal(bt.flagged, 5);
  assert.equal(bt.actuallyRefused, 4);
  assert.equal(bt.precision, 60); // 3 / 5
  assert.equal(bt.recall, 75); // 3 / 4
  assert.equal(bt.smallSampleWarning, false);
});
