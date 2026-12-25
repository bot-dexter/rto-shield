# RTO Shield

RTO Shield helps small Indian D2C brands flag risky cash-on-delivery (COD) orders before dispatch, track return-to-origin (RTO) rates by pincode and product, backtest scoring rules against past outcomes, ingest store webhooks safely, and queue COD confirmation checks with retries.

> **Status:** Live MVP deployed on Render (free tier) + MongoDB Atlas (M0 free) at **https://rto-shield-zshf.onrender.com** (source: https://github.com/bot-dexter/rto-shield). Uses synthetic sample data and a mock messaging provider — no paid services are configured.
>
> *Note: Render's free web service sleeps after 15 minutes of inactivity; the first request after sleep can take ~30–60 seconds to wake up.*

## Architecture

```mermaid
flowchart LR
  Browser["React + Vite Dashboard"]
  API["Express 5 API (server/app.js)"]
  Auth["Auth (scrypt + HttpOnly HS256 JWT)"]
  Score["Rule Scorer (server/score.js)"]
  CSV["CSV Importer (point-in-time)"]
  Analytics["Analytics & Backtest ($facet)"]
  Webhook["Order Webhook (HMAC + Idempotency)"]
  Worker["Background Worker (server/queue.js)"]
  Mock["Mock Messaging Provider (masked phone)"]
  Mongo[("MongoDB")]

  Browser -->|"Same-origin /api/* + Cookie"| API
  API --> Auth
  API --> Score
  API --> CSV
  API --> Analytics
  API --> Worker
  Store["External Store / Checkout"] -->|"POST /api/webhooks/orders/:storeId\nX-RTO-Timestamp + X-RTO-Signature + X-Idempotency-Key"| Webhook
  Webhook --> Score
  Webhook --> Mongo
  Auth --> Mongo
  Score --> Mongo
  CSV --> Mongo
  Analytics --> Mongo
  Worker -->|"Atomic findOneAndUpdate + Backoff"| Mongo
  Worker -->|"phoneMasked only"| Mock
```

### Data Collections (MongoDB)
- `stores` — store account (`storeName`, lowercase unique `email`, salted `scrypt` `passwordHash`, `webhookSecret`).
- `orders` — store-scoped orders (`{ storeId, orderId }` unique, normalized `phone` kept server-side, `phoneMasked` returned in API, `product`, `orderedAt`, `source`, `score`, `level`, `reasons`).
- `webhookevents` — unique `{ storeId, eventId }` lock for race-safe webhook idempotency.
- `jobs` — `cod_confirmation` jobs (unique `orderRef` per order, `attempts`, `maxAttempts`, `nextRunAt`, `status: queued | processing | sent | dead`). Raw phone numbers are never copied into `jobs`.

## Local Setup

Requirements: **Node.js 20+** and **MongoDB** (local service or Atlas connection string).

### 1. Server
```bash
cd server
npm install
cp .env.example .env
# Generate a strong JWT_SECRET and put it in server/.env:
node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
npm test
npm run dev
```

On Windows PowerShell, if `node` is installed in `C:\Users\HP\AppData\Local\node-lts` and not on `PATH`:
```powershell
$env:PATH = "C:\Users\HP\AppData\Local\node-lts;" + $env:PATH
```

### 2. Client (second terminal)
```bash
cd client
npm install
npm run dev
```

Open http://localhost:5173. In dev, Vite proxies `/api` to `http://localhost:4000`.

### 3. Trying It Out (Synthetic Data Only)
- Sign up a store account (e.g., Store A) and optionally a second store (Store B) to verify complete tenant isolation.
- Click **Import past orders (CSV)** and upload [sample-data/synthetic-orders-sample.csv](sample-data/synthetic-orders-sample.csv) (clearly synthetic fake `90000xxxxx` phones, out-of-order dates, 1 duplicate, 2 invalid rows).
- Open **Analytics & backtest** to inspect pincode/product return rates and switch the threshold between `35`, `60`, and `80` (or filter to `COD only`).
- Open **Webhook & confirmation queue** to generate a signing secret and view mock confirmation jobs created for high-risk pending COD orders.

## API Overview

| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Health check (`{ status, db }`) |
| `POST /api/auth/signup` | Public (rate-limited) | Create store account, set `HttpOnly` JWT cookie |
| `POST /api/auth/login` | Public (rate-limited) | Verify credentials, set `HttpOnly` JWT cookie |
| `POST /api/auth/logout` | Public | Clear session cookie |
| `GET /api/auth/me` | Cookie | Current store profile |
| `POST /api/orders` | Cookie | Create & score order (enqueues job if high-risk COD) |
| `GET /api/orders` | Cookie | Latest 100 store orders (`?status=&level=`) |
| `PATCH /api/orders/:id` | Cookie | Update status (`pending \| delivered \| refused`) |
| `POST /api/orders/import` | Cookie | CSV import with column mapping & point-in-time scoring |
| `GET /api/analytics` | Cookie | Full-store pincode/product rates & backtest (`?threshold=&payment=`) |
| `GET /api/webhook/settings` | Cookie | Webhook endpoint & masked secret hint |
| `POST /api/webhook/secret/rotate` | Cookie | Generate/rotate HMAC secret (returned once) |
| `POST /api/webhooks/orders/:storeId` | HMAC + Timestamp | Signed, idempotent order webhook |
| `GET /api/jobs` | Cookie | Latest 50 confirmation jobs for store |
| `POST /api/jobs/:id/retry` | Cookie | Re-queue a `dead` confirmation job |

## Tests

```bash
cd server
npm test       # Unit + end-to-end API tests against MongoDB (rto_shield_test_p2)
npm run test:unit  # Fast DB-free unit tests only
```

All tests use synthetic records and delete only the documents they create — never dropping databases.

## Deployment

### Option A: Single-Origin Docker Container
```bash
docker build -t rto-shield .
docker run --rm -p 4000:4000 \
  -e MONGO_URL="mongodb+srv://<user>:<password>@<cluster>/rto" \
  -e JWT_SECRET="<at-least-32-random-characters>" \
  rto-shield
```

When `NODE_ENV=production` and `client/dist` exists, Express serves both the API and the built React app from one origin (`/` and `/api/*`), sets `trust proxy` to `1` for HTTPS `Secure` cookies behind a reverse proxy, and enables basic security headers (`nosniff`, `DENY`, `no-referrer`).

### Option B: PaaS (Render / Railway / Fly) + MongoDB Atlas
1. Set environment variables: `NODE_ENV=production`, `MONGO_URL`, `JWT_SECRET` (≥ 32 random chars), `PORT`.
2. Build command: `cd client && npm ci && npm run build && cd ../server && npm ci --omit=dev`.
3. Start command: `cd server && node index.js`.
4. Health check path: `/api/health`.

### Migrating From an Earlier Single-Store DB
If upgrading a database created before Phase 2, drop the legacy global unique `orderId_1` index on `orders` once so different stores can reuse the same `orderId` (the server logs a startup warning until it is removed).

## Honest Limitations & Trade-Offs

- **Rule weights are guesses, not trained probabilities.** `server/score.js` weights (`+40` past refusal, `-15` delivered, `+15` high value, `+20` short address, `+25` invalid pincode) have not been tuned on real store outcomes.
- **No ML model yet (intentional).** Phase 6 checked the repo and local DB and found only 9 synthetic CSV rows and 2 legacy manual orders. Training a Python model on synthetic/tiny data would invent meaningless metrics, so ML is gated until real labelled outcomes (hundreds+ of delivered/refused COD orders) are available for chronological train/test evaluation.
- **Point-in-time CSV date approximation.** CSV imports here don't include separate `deliveredAt`/`refusedAt` timestamps, so scoring counts completed orders with strictly earlier `orderedAt`. Real courier RTO events arrive days after order placement.
- **Mock messaging provider.** The confirmation queue does not send real SMS or WhatsApp messages and logs masked phone numbers only (`XXXXXX3210`).
- **Job queue recovery.** Jobs stuck in `processing` (after a worker crash or restart) are automatically reclaimed after 60 seconds (`lockedAt` visibility timeout) and either re-queued or marked `dead` if `maxAttempts` was reached.
- **Stateless JWT logout & in-memory rate limiter.** Logout clears the `HttpOnly` cookie (copied tokens stay valid until 7-day expiry without a server-side revocation list). The built-in auth rate limiter lives in process memory; multi-instance deployments should use Redis or edge rate limiting.
- **Dependency status.** `npm audit` reports `0` vulnerabilities after upgrading `mongoose` to `9.13.6`.

## Live Verification Summary

Verified end-to-end on `https://rto-shield-zshf.onrender.com` (2026-12-25) using strictly synthetic test stores (`LIVE-1798219960416`, `@example.test` emails, fake `90000xxxxx` phones):
- `GET /api/health` → `200 {"status":"ok","db":"connected"}` with `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- `GET /` serves built React SPA; unknown `/api/*` returns JSON `404`; unauthenticated `/api/orders` returns `401`.
- Signup (2 stores) sets `HttpOnly; Secure; SameSite=Lax` cookie; `GET /api/auth/me` authenticates properly.
- CSV import (out-of-order dates, 1 duplicate, 2 invalid rows) imported `3`, flagged `1` duplicate and `2` rejected with no raw phone numbers exposed, and scored point-in-time (`20` / `60` / `60`, masked `XXXXXX0777`).
- `GET /api/analytics?threshold=60` computed store-scoped summary & backtest (`completed=2`, `returnRate=50%`).
- Signed order webhook rejected bad/cross-store HMAC signatures (`401`), accepted valid signed high-risk COD order (`201`, `jobEnqueued: true`), and returned `200 { duplicate: true }` on idempotency replay.
- Live background worker processed the confirmation job to `sent` (`mock_ff4ae27ed85d`, `attempts=1`).
- Multi-store isolation confirmed: Store B created the same `orderId` (`201`), got `404` on cross-store `PATCH`, saw zero history/analytics/job leak, and did not inherit Store A's refused history.

*(Not yet tested live with real customer data or crash-injection — stale `processing` recovery is verified by local integration test `reclaimStaleJobs` in `server/api.test.js`.)*
- **Privacy note.** Never commit `.env` or real customer exports. Raw phone numbers are normalized in MongoDB for history matching and masked everywhere else (`phoneMasked`).
