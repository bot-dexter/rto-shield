import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWebhookSecret, maskSecret, signWebhookPayload, verifyWebhookSignature } from './webhook.js';

const secret = generateWebhookSecret();
const rawBody = Buffer.from(JSON.stringify({ orderId: 'ORD-1', amount: 1500 }), 'utf8');
const now = 1700000000;

test('verifyWebhookSignature accepts valid signature and optional sha256= prefix', () => {
  const sig = signWebhookPayload({ rawBody, timestamp: String(now), secret });
  assert.equal(
    verifyWebhookSignature({ rawBody, timestampHeader: String(now), signatureHeader: sig, secret, nowSeconds: now }).ok,
    true,
  );
  assert.equal(
    verifyWebhookSignature({ rawBody, timestampHeader: String(now), signatureHeader: `sha256=${sig}`, secret, nowSeconds: now }).ok,
    true,
  );
});

test('verifyWebhookSignature rejects tampered body, wrong secret, and stale/future timestamp', () => {
  const sig = signWebhookPayload({ rawBody, timestamp: String(now), secret });
  const tampered = Buffer.from(JSON.stringify({ orderId: 'ORD-1', amount: 1 }), 'utf8');
  assert.equal(
    verifyWebhookSignature({ rawBody: tampered, timestampHeader: String(now), signatureHeader: sig, secret, nowSeconds: now }).ok,
    false,
  );
  assert.equal(
    verifyWebhookSignature({ rawBody, timestampHeader: String(now), signatureHeader: sig, secret: generateWebhookSecret(), nowSeconds: now }).ok,
    false,
  );
  assert.equal(
    verifyWebhookSignature({ rawBody, timestampHeader: String(now - 301), signatureHeader: sig, secret, nowSeconds: now }).ok,
    false,
  );
  assert.equal(
    verifyWebhookSignature({ rawBody, timestampHeader: String(now + 301), signatureHeader: sig, secret, nowSeconds: now }).ok,
    false,
  );
  assert.equal(
    verifyWebhookSignature({ rawBody, timestampHeader: 'bad', signatureHeader: sig, secret, nowSeconds: now }).ok,
    false,
  );
});

test('maskSecret keeps only last 4 characters', () => {
  assert.equal(maskSecret('abcdef1234'), '••••1234');
  assert.equal(maskSecret(''), null);
});
