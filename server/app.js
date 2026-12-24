import express from 'express';
import mongoose from 'mongoose';
import { Order, PAYMENTS, STATUSES, LEVELS, serializeOrder } from './models/Order.js';
import { isValidPhone, normalizePhone } from './phone.js';
import { scoreOrder } from './score.js';

const ORDER_LIST_LIMIT = 100;

function readString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({
      status: connected ? 'ok' : 'error',
      db: connected ? 'connected' : 'disconnected',
    });
  });

  app.post('/api/orders', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const orderId = readString(body.orderId);
    const phone = normalizePhone(body.phone);
    const address = readString(body.address);
    const pincode = readString(body.pincode);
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
      Order.countDocuments({ phone, status: 'refused' }),
      Order.countDocuments({ phone, status: 'delivered' }),
    ]);

    const risk = scoreOrder({ orderId, phone, address, pincode, amount, payment }, { refused, delivered });
    const order = await Order.create({ orderId, phone, address, pincode, amount, payment, ...risk });
    res.status(201).json(serializeOrder(order));
  });

  app.get('/api/orders', async (req, res) => {
    const filter = {};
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

    const orders = await Order.find(filter).sort('-createdAt').limit(ORDER_LIST_LIMIT);
    res.json(orders.map(serializeOrder));
  });

  app.patch('/api/orders/:id', async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const status = readString(req.body?.status);
    if (!STATUSES.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${STATUSES.join(', ')}` });
    }

    const order = await Order.findByIdAndUpdate(
      req.params.id,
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
    if (err.code === 11000) {
      return res.status(409).json({ error: 'This order ID already exists' });
    }
    if (err.name === 'ValidationError' || err.name === 'CastError') {
      return res.status(400).json({ error: err.message });
    }
    // Log error type/message only; never log request bodies or phone numbers.
    console.error('Unhandled API error:', err.name, err.message);
    res.status(500).json({ error: 'Server error' });
  });

  return app;
}
