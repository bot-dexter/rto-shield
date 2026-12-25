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
import { importOrdersFromCsv } from './csvImport.js';
import { Order, PAYMENTS, STATUSES, LEVELS, serializeOrder } from './models/Order.js';
import { Store, serializeStore } from './models/Store.js';
import { isValidPhone, normalizePhone } from './phone.js';
import { scoreOrder } from './score.js';

const ORDER_LIST_LIMIT = 100;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function createApp({ jwtSecret } = {}) {
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('createApp requires a jwtSecret of at least 32 characters');
  }

  const app = express();
  const smallJson = express.json({ limit: '100kb' });
  const csvJson = express.json({ limit: '2mb' });

  app.use((req, res, next) => {
    if (req.path === '/api/orders/import') return csvJson(req, res, next);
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

  app.get('/api/health', (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({
      status: connected ? 'ok' : 'error',
      db: connected ? 'connected' : 'disconnected',
    });
  });

  app.post('/api/auth/signup', async (req, res) => {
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

  app.post('/api/auth/login', async (req, res) => {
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
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const orderId = readString(body.orderId);
    const phone = normalizePhone(body.phone);
    const address = readString(body.address);
    const pincode = readString(body.pincode);
    const product = readString(body.product).slice(0, 120);
    const payment = readString(body.payment).toUpperCase();
    const amount = body.amount === '' || body.amount === null || body.amount === undefined
      ? NaN
      : Number(body.amount);

    if (!orderId) return res.status(400).json({ error: 'Order ID is required' });
    if (!isValidPhone(phone)) return res.status(400).json({ error: 'Phone must contain 10 to 15 digits' });
    if (!address) return res.status(400).json({ error: 'Address is required' });
    if (!pincode) return res.status(400).json({ error: 'Pincode is required' });
    if (!Number.isFinite(amount) || amount < 1) return res.status(400).json({ error: 'Amount must be a number of at least 1' });
    if (!PAYMENTS.includes(payment)) return res.status(400).json({ error: 'Payment must be COD or PREPAID' });

    const [refused, delivered] = await Promise.all([
      Order.countDocuments({ storeId: req.storeId, phone, status: 'refused' }),
      Order.countDocuments({ storeId: req.storeId, phone, status: 'delivered' }),
    ]);

    const risk = scoreOrder({ orderId, phone, address, pincode, amount, payment }, { refused, delivered });
    const order = await Order.create({
      storeId: req.storeId,
      orderId,
      phone,
      address,
      pincode,
      product,
      amount,
      payment,
      source: 'manual',
      orderedAt: new Date(),
      ...risk,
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
      { new: true, runValidators: true },
    );
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(serializeOrder(order));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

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
    // Log error type/message only; never log request bodies, passwords, or phone numbers.
    console.error('Unhandled API error:', err.name, err.message);
    res.status(500).json({ error: 'Server error' });
  });

  return app;
}
