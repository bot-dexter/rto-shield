import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { Order } from './models/Order.js';
import { createMockProvider, startWorker } from './queue.js';

if (existsSync('.env') && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile('.env');
}

const PORT = Number(process.env.PORT) || 4000;
const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/rto';
const isProd = process.env.NODE_ENV === 'production';

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  if (isProd) {
    console.error('JWT_SECRET must be set to at least 32 characters in production.');
    process.exit(1);
  }
  jwtSecret = randomBytes(32).toString('hex');
  console.warn('Warning: JWT_SECRET not set (or < 32 chars). Using a temporary secret; logins reset on restart.');
}

await mongoose.connect(MONGO_URL);

// Warn (without deleting anything) if the Phase 1 global unique index on orderId still exists.
try {
  const indexes = await Order.collection.indexes();
  const legacyOrderIdIdx = indexes.find(
    idx => idx.unique && idx.key && Object.keys(idx.key).length === 1 && idx.key.orderId === 1,
  );
  if (legacyOrderIdIdx) {
    console.warn(
      `Warning: legacy global unique index "${legacyOrderIdIdx.name}" found on orders. ` +
      'Two stores cannot share the same orderId until you drop it manually.',
    );
  }
} catch {
  // Collection may not exist yet on a fresh database.
}

const app = createApp({ jwtSecret });
const worker = startWorker({ provider: createMockProvider() });
const server = app.listen(PORT, () => console.log(`API on http://localhost:${PORT}`));

async function shutdown() {
  worker.stop();
  server.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
