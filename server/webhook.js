import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const MAX_WEBHOOK_SKEW_SECONDS = 300; // 5 minutes replay protection window

export function generateWebhookSecret() {
  return randomBytes(32).toString('hex');
}

export function maskSecret(secret) {
  if (!secret || typeof secret !== 'string' || secret.length < 4) return null;
  return `••••${secret.slice(-4)}`;
}

export function signWebhookPayload({ rawBody, timestamp, secret }) {
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  return createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(bodyBuf)
    .digest('hex');
}

export function verifyWebhookSignature({
  rawBody,
  timestampHeader,
  signatureHeader,
  secret,
  nowSeconds = Math.floor(Date.now() / 1000),
  maxSkewSeconds = MAX_WEBHOOK_SKEW_SECONDS,
}) {
  if (!secret || !Buffer.isBuffer(rawBody)) {
    return { ok: false, error: 'Invalid webhook signature' };
  }
  const tsStr = typeof timestampHeader === 'string' ? timestampHeader.trim() : '';
  if (!/^\d+$/.test(tsStr)) {
    return { ok: false, error: 'Missing or invalid X-RTO-Timestamp header' };
  }
  const ts = Number(tsStr);
  if (Math.abs(nowSeconds - ts) > maxSkewSeconds) {
    return { ok: false, error: 'Webhook timestamp outside allowed window' };
  }

  let provided = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';
  if (provided.startsWith('sha256=')) provided = provided.slice(7);
  if (!/^[a-fA-F0-9]{64}$/.test(provided)) {
    return { ok: false, error: 'Missing or invalid X-RTO-Signature header' };
  }

  const expectedHex = signWebhookPayload({ rawBody, timestamp: tsStr, secret });
  const providedBuf = Buffer.from(provided.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return { ok: false, error: 'Invalid webhook signature' };
  }

  return { ok: true };
}
