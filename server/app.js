import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import { DEFAULT_THRESHOLD, getStoreAnalytics } from './analytics.js';
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  cookieOptions,
  hashPassword,
  parseCookies,
  signToken,
  verifyPassword,
  verifyToken,
} from './auth.js';
import { parseOrderDate } from './csv.js';
import { importOrdersFromCsv } from './csvImport.js';
import { Job, serializeJob } from './models/Job.js';
import { Order, PAYMENTS, STATUSES, LEVELS, serializeOrder } from './models/Order.js';
import { Store, serializeStore } from './models/Store.js';
import { WebhookEvent } from './models/WebhookEvent.js';
import { isValidPhone, normalizePhone } from './phone.js';
import { enqueueCodConfirmation } from './queue.js';
import { createRateLimiter } from './rateLimit.js';
import { scoreOrder } from './score.js';
import { generateWebhookSecret, maskSecret, verifyWebhookSignature } from './webhook.js';

const ORDER_LIST_LIMIT = 100;
const JOB_LIST_LIMIT = 50;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function parseOrderInput(body) {
  const b = body && typeof body === 'object' ? body : {};
  const orderId = readString(b.orderId);
  const phone = normalizePhone(b.phone);
  const address = readString(b.address);
  const pincode = readString(b.pincode);
  const product = readString(b.product).slice(0, 120);
  const payment = readString(b.payment).toUpperCase();
  const amount = b.amount === '' || b.amount === null || b.amount === undefined
    ? NaN
    : Number(b.amount);

  if (!orderId) return { error: 'Order ID is required' };
  if (!isValidPhone(phone)) return { error: 'Phone must contain 10 to 15 digits' };
  if (!address) return { error: 'Address is required' };
  if (!pincode) return { error: 'Pincode is required' };
  if (!Number.isFinite(amount) || amount < 1) return { error: 'Amount must be a number of at least 1' };
  if (!PAYMENTS.includes(payment)) return { error: 'Payment must be COD or PREPAID' };

  let orderedAt = new Date();
  if (b.orderedAt !== undefined && readString(b.orderedAt) !== '') {
    const parsed = parseOrderDate(readString(b.orderedAt));
    if (!parsed) return { error: 'Invalid order date (use ISO or DD/MM/YYYY)' };
    orderedAt = parsed;
  }

  return { data: { orderId, phone, address, pincode, product, amount, payment, orderedAt } };
}

export function createApp({
  jwtSecret,
  clientDistDir,
  trustProxy = false,
  authRateLimit = { windowMs: 15 * 60 * 1000, max: 30 },
} = {}) {
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('createApp requires a jwtSecret of at least 32 characters');
  }

  const app = express();
  app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });

  const authLimiter = createRateLimiter(authRateLimit);
  const smallJson = express.json({ limit: '100kb' });
  const csvJson = express.json({ limit: '2mb' });
  const webhookJson = express.json({
    limit: '100kb',
    verify: (req, _res, buf) => {
      req.rawBody = Buffer.from(buf);
    },
  });

  app.use((req, res, next) => {
    if (req.path === '/api/orders/import') return csvJson(req, res, next);
    if (req.path.startsWith('/api/webhooks/')) return webhookJson(req, res, next);
    return smallJson(req, res, next);
  });

  async function requireAuth(req, res, next) {
    const cookies = parseCookies(req.headers.cookie);
    const payload = verifyToken(cookies[SESSION_COOKIE], jwtSecret);
    if (!payload || !mongoose.isValidObjectId(payload.sub)) {
      return res.status(401).json({ error: 'Please sign in' });
    }
    const store = await Store.findById(payload.sub).select('storeName email').lean();
    if (!store) {
      return res.status(401).json({ error: 'Please sign in' });
    }
    req.store = store;
    req.storeId = store._id;
    next();
  }

  function startSession(res, store) {
    const token = signToken({ sub: String(store._id) }, jwtSecret, SESSION_TTL_SECONDS);
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: SESSION_TTL_SECONDS * 1000 });
  }

  async function createScoredOrder({ storeId, data, source }) {
    const [refused, delivered] = await Promise.all([
      Order.countDocuments({ storeId, phone: data.phone, status: 'refused' }),
      Order.countDocuments({ storeId, phone: data.phone, status: 'delivered' }),
    ]);
    const risk = scoreOrder(data, { refused, delivered });
    const order = await Order.create({ storeId, ...data, source, ...risk });
    const job = await enqueueCodConfirmation({ storeId, order });
    return { order, jobEnqueued: Boolean(job) };
  }

  app.get('/api/health', (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({
      status: connected ? 'ok' : 'error',
      db: connected ? 'connected' : 'disconnected',
    });
  });

  app.post('/api/auth/signup', authLimiter, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const storeName = readString(body.storeName);
    const email = readString(body.email).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (storeName.length < 2 || storeName.length > 100) {
      return res.status(400).json({ error: 'Store name must be 2 to 100 characters' });
    }
    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be 8 to 128 characters' });
    }

    const passwordHash = await hashPassword(password);
    const store = await Store.create({ storeName, email, passwordHash });
    startSession(res, store);
    res.status(201).json({ store: serializeStore(store) });
  });

  app.post('/api/auth/login', authLimiter, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = readString(body.email).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!EMAIL_REGEX.test(email) || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const store = await Store.findOne({ email }).select('+passwordHash');
    const valid = store ? await verifyPassword(password, store.passwordHash) : false;
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    startSession(res, store);
    res.json({ store: serializeStore(store) });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE, cookieOptions());
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ store: serializeStore(req.store) });
  });

  app.get('/api/webhook/settings', requireAuth, async (req, res) => {
    const store = await Store.findById(req.storeId).select('+webhookSecret').lean();
    res.json({
      configured: Boolean(store?.webhookSecret),
      endpoint: `/api/webhooks/orders/${req.storeId}`,
      secretHint: maskSecret(store?.webhookSecret),
    });
  });

  app.post('/api/webhook/secret/rotate', requireAuth, async (req, res) => {
    const secret = generateWebhookSecret();
    await Store.findByIdAndUpdate(req.storeId, { webhookSecret: secret });
    // Returned ONCE on rotation; subsequent GET /api/webhook/settings returns only a masked hint.
    res.json({
      configured: true,
      endpoint: `/api/webhooks/orders/${req.storeId}`,
      secretHint: maskSecret(secret),
      secret,
    });
  });

  app.post('/api/webhooks/orders/:storeId', async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.storeId)) {
      return res.status(401).json({ error: 'Invalid webhook signature' });
    }
    const store = await Store.findById(req.params.storeId).select('+webhookSecret').lean();
    if (!store?.webhookSecret) {
      return res.status(401).json({ error: 'Invalid webhook signature' });
    }

    const sigCheck = verifyWebhookSignature({
      rawBody: req.rawBody,
      timestampHeader: req.get('X-RTO-Timestamp'),
      signatureHeader: req.get('X-RTO-Signature'),
      secret: store.webhookSecret,
    });
    if (!sigCheck.ok) {
      return res.status(401).json({ error: sigCheck.error });
    }

    const eventId = readString(req.get('X-Idempotency-Key')) || readString(req.body?.eventId);
    if (!eventId || eventId.length > 128) {
      return res.status(400).json({ error: 'Missing or invalid X-Idempotency-Key (or body.eventId)' });
    }

    const parsed = parseOrderInput(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    let eventDoc;
    try {
      eventDoc = await WebhookEvent.create({
        storeId: store._id,
        eventId,
        orderId: parsed.data.orderId,
        status: 'processing',
      });
    } catch (err) {
      if (err.code === 11000) {
        return res.status(200).json({ duplicate: true, eventId });
      }
      throw err;
    }

    try {
      const { order, jobEnqueued } = await createScoredOrder({
        storeId: store._id,
        data: parsed.data,
        source: 'webhook',
      });
      await WebhookEvent.findByIdAndUpdate(eventDoc._id, { status: 'processed' });
      return res.status(201).json({ duplicate: false, order: serializeOrder(order), jobEnqueued });
    } catch (err) {
      if (err.code === 11000) {
        await WebhookEvent.findByIdAndUpdate(eventDoc._id, { status: 'processed' });
        return res.status(200).json({ duplicate: true, eventId, reason: 'order_already_exists' });
      }
      // Release the processing lock so a genuine retry can succeed after transient errors.
      await WebhookEvent.findByIdAndDelete(eventDoc._id).catch(() => {});
      throw err;
    }
  });

  app.get('/api/jobs', requireAuth, async (req, res) => {
    const jobs = await Job.find({ storeId: req.storeId })
      .sort({ createdAt: -1 })
      .limit(JOB_LIST_LIMIT);
    res.json(jobs.map(serializeJob));
  });

  app.post('/api/jobs/:id/retry', requireAuth, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid job ID' });
    }
    const job = await Job.findOneAndUpdate(
      { _id: req.params.id, storeId: req.storeId, status: 'dead' },
      { $set: { status: 'queued', attempts: 0, nextRunAt: new Date(), lockedAt: null, lastError: '' } },
      { returnDocument: 'after' },
    );
    if (!job) return res.status(404).json({ error: 'Failed job not found' });
    res.json(serializeJob(job));
  });

  app.get('/api/analytics', requireAuth, async (req, res) => {
    let threshold = DEFAULT_THRESHOLD;
    if (req.query.threshold !== undefined) {
      const raw = readString(req.query.threshold);
      if (!/^\d+$/.test(raw)) {
        return res.status(400).json({ error: 'Threshold must be an integer between 0 and 100' });
      }
      threshold = Number(raw);
      if (threshold < 0 || threshold > 100) {
        return res.status(400).json({ error: 'Threshold must be an integer between 0 and 100' });
      }
    }

    let payment;
    if (req.query.payment !== undefined && readString(req.query.payment).toUpperCase() !== 'ALL') {
      payment = readString(req.query.payment).toUpperCase();
      if (!PAYMENTS.includes(payment)) {
        return res.status(400).json({ error: 'Payment filter must be ALL, COD, or PREPAID' });
      }
    }

    const report = await getStoreAnalytics({ storeId: req.storeId, threshold, payment });
    res.json(report);
  });

  app.post('/api/orders/import', requireAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const report = await importOrdersFromCsv({
      storeId: req.storeId,
      csvText: body.csvText,
      mapping: body.mapping,
    });
    res.json(report);
  });

  app.post('/api/orders', requireAuth, async (req, res) => {
    const parsed = parseOrderInput(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const { order } = await createScoredOrder({
      storeId: req.storeId,
      data: parsed.data,
      source: 'manual',
    });
    res.status(201).json(serializeOrder(order));
  });

  app.get('/api/orders', requireAuth, async (req, res) => {
    const filter = { storeId: req.storeId };
    if (req.query.status !== undefined) {
      const status = readString(req.query.status);
      if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status filter' });
      filter.status = status;
    }
    if (req.query.level !== undefined) {
      const level = readString(req.query.level);
      if (!LEVELS.includes(level)) return res.status(400).json({ error: 'Invalid level filter' });
      filter.level = level;
    }

    const orders = await Order.find(filter).sort({ orderedAt: -1, createdAt: -1 }).limit(ORDER_LIST_LIMIT);
    res.json(orders.map(serializeOrder));
  });

  app.patch('/api/orders/:id', requireAuth, async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const status = readString(req.body?.status);
    if (!STATUSES.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${STATUSES.join(', ')}` });
    }

    const order = await Order.findOneAndUpdate(
      { _id: req.params.id, storeId: req.storeId },
      { status },
      { returnDocument: 'after', runValidators: true },
    );
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(serializeOrder(order));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Optional single-origin static serving for production deployments.
  if (clientDistDir && existsSync(path.join(clientDistDir, 'index.html'))) {
    app.use(express.static(clientDistDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request payload is too large' });
    }
    if (err.statusCode >= 400 && err.statusCode < 500) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (err.code === 11000) {
      if (err.keyPattern?.email) {
        return res.status(409).json({ error: 'An account with this email already exists' });
      }
      return res.status(409).json({ error: 'This order ID already exists for your store' });
    }
    if (err.name === 'ValidationError' || err.name === 'CastError') {
      return res.status(400).json({ error: err.message });
    }
    // Log error type/message only; never log request bodies, passwords, secrets, or phone numbers.
    console.error('Unhandled API error:', err.name, err.message);
    res.status(500).json({ error: 'Server error' });
  });

  return app;
}
