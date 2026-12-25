import { randomBytes } from 'node:crypto';
import { Job } from './models/Job.js';
import { Order } from './models/Order.js';
import { maskPhone } from './phone.js';

export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_BACKOFF_BASE_MS = 5000;

// Mock messaging provider — zero paid services, never sends real SMS/WhatsApp, logs masked phone only.
export function createMockProvider({ logger = console } = {}) {
  return {
    name: 'mock',
    async sendCodConfirmation({ orderId, phoneMasked, amount }) {
      const messageId = `mock_${randomBytes(6).toString('hex')}`;
      logger.log(`[mock-provider] Queued confirmation ${messageId} for ${orderId} (${phoneMasked}, ₹${amount})`);
      return { messageId };
    },
  };
}

export function shouldQueueCodConfirmation(order) {
  return order.payment === 'COD' && order.level === 'high' && order.status === 'pending';
}

export async function enqueueCodConfirmation({ storeId, order, maxAttempts = DEFAULT_MAX_ATTEMPTS }) {
  if (!shouldQueueCodConfirmation(order)) return null;
  try {
    return await Job.create({
      storeId,
      orderRef: order._id,
      orderId: order.orderId,
      type: 'cod_confirmation',
      status: 'queued',
      attempts: 0,
      maxAttempts,
      nextRunAt: new Date(),
    });
  } catch (err) {
    // Unique orderRef prevents duplicate jobs even on retried webhook calls.
    if (err.code === 11000) return null;
    throw err;
  }
}

export async function processNextJob({
  provider,
  now = new Date(),
  backoffBaseMs = DEFAULT_BACKOFF_BASE_MS,
  storeId,
} = {}) {
  const claimFilter = { status: 'queued', nextRunAt: { $lte: now } };
  if (storeId) claimFilter.storeId = storeId;

  // Atomic claim ensures two workers never pick up the same job simultaneously.
  const job = await Job.findOneAndUpdate(
    claimFilter,
    { $set: { status: 'processing' }, $inc: { attempts: 1 } },
    { sort: { nextRunAt: 1, createdAt: 1 }, returnDocument: 'after' },
  );
  if (!job) return null;

  const order = await Order.findById(job.orderRef).select('orderId phone amount status').lean();
  if (!order || order.status !== 'pending') {
    job.status = 'dead';
    job.lastError = !order ? 'Order not found' : `Order is no longer pending (${order.status})`;
    await job.save();
    return job;
  }

  try {
    const result = await provider.sendCodConfirmation({
      orderId: order.orderId,
      phoneMasked: maskPhone(order.phone),
      amount: order.amount,
    });
    job.status = 'sent';
    job.providerMessageId = String(result?.messageId || '');
    job.sentAt = now;
    job.lastError = '';
    await job.save();
    return job;
  } catch (err) {
    const message = String(err?.message || 'Provider error').slice(0, 300);
    job.lastError = message;
    if (job.attempts >= job.maxAttempts) {
      job.status = 'dead';
    } else {
      // Exponential backoff: base * 2^(attempts - 1)
      const delayMs = backoffBaseMs * (2 ** Math.max(0, job.attempts - 1));
      job.status = 'queued';
      job.nextRunAt = new Date(now.getTime() + delayMs);
    }
    await job.save();
    return job;
  }
}

export function startWorker({
  provider,
  intervalMs = 5000,
  backoffBaseMs = DEFAULT_BACKOFF_BASE_MS,
  logger = console,
} = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      // Drain due jobs one by one without overlapping ticks.
      while (await processNextJob({ provider, backoffBaseMs })) {
        // continue until no due jobs remain
      }
    } catch (err) {
      logger.error('Queue worker error:', err.name, err.message);
    } finally {
      running = false;
    }
  }, intervalMs);

  timer.unref?.();
  return {
    stop() {
      clearInterval(timer);
    },
  };
}
