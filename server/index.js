import mongoose from 'mongoose';
import { existsSync } from 'node:fs';
import { createApp } from './app.js';

if (existsSync('.env') && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile('.env');
}

const PORT = Number(process.env.PORT) || 4000;
const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/rto';

await mongoose.connect(MONGO_URL);
const app = createApp();
const server = app.listen(PORT, () => console.log(`API on http://localhost:${PORT}`));

async function shutdown() {
  server.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
