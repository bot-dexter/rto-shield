# RTO Shield — Progress

Last updated: 2026-12-25
Project root: `D:\rto-shield\rto-shield` (inside workspace `D:\rto-shield`)

## Environment Notes
- Node.js: `v26.13.1` at `C:\Users\HP\AppData\Local\node-lts\node.exe` (not on default shell `PATH`; prepend `C:\Users\HP\AppData\Local\node-lts` in PowerShell when running `node`/`npm`).
- npm: `11.20.0` at `C:\Users\HP\AppData\Local\node-lts\npm.cmd`.
- MongoDB: Server `8.2` installed and running as Windows service `MongoDB` on `mongodb://127.0.0.1:27017`.
- Python: `Python 3.13` available (`C:\Users\HP\AppData\Local\Programs\Python\Python313\python.exe`).

## Done
- Audited all original files in `server/` and `client/`.
- Initialized git repository in `D:\rto-shield\rto-shield` (branch `main`).
- **Phase 1 — Run with MongoDB, test every endpoint, fix bugs** (`cd45751`).
- **Phase 2 — Signup/login, store-scoped orders/history, per-store unique order ID** (`75ce269`).
- **Phase 3 — CSV import with column mapping, validation, duplicate handling, rejected-row report, and point-in-time scoring** (`b485476`).
- **Phase 4 — Analytics & rule backtest** (`f529107`).
- **Phase 5 — Signed order webhook, idempotency, and MongoDB job queue with retries (mock provider)** (complete, awaiting user OK):
  - Updated `server/models/Store.js` (`webhookSecret`, `select: false`) and `server/models/Order.js` (`source` includes `'webhook'`).
  - Added `server/webhook.js`: `generateWebhookSecret`, `maskSecret`, `signWebhookPayload`, and `verifyWebhookSignature` (raw-body HMAC-SHA256 of `${timestamp}.${rawBody}`, `timingSafeEqual`, ±5-minute timestamp replay window, accepts optional `sha256=` prefix).
  - Added `server/models/WebhookEvent.js`: compound unique `{ storeId: 1, eventId: 1 }` for race-safe idempotency.
  - Added `server/models/Job.js`: `cod_confirmation` jobs with unique `orderRef` (at most one confirmation job per order), `attempts`, `maxAttempts`, `nextRunAt`, `lastError`, `providerMessageId`, `sentAt`; omits raw phone numbers (reads phone from `Order` only at send time and passes masked phone to provider).
  - Added `server/queue.js`: `createMockProvider` (no paid services, never sends real SMS/WhatsApp, logs masked phone only), `enqueueCodConfirmation` (high-risk pending COD orders only), atomic `processNextJob` (`findOneAndUpdate` claim + exponential backoff `base * 2^(attempts-1)` + `dead` state when exhausted + skips orders no longer pending), and non-overlapping `startWorker`.
  - Updated `server/app.js` & `server/index.js`: scoped raw-body capture to `/api/webhooks/`, factored shared `parseOrderInput` and `createScoredOrder` helpers, added `GET /api/webhook/settings`, `POST /api/webhook/secret/rotate` (plaintext secret returned once), `POST /api/webhooks/orders/:storeId` (HMAC + idempotency + lock release on transient failure), `GET /api/jobs`, and `POST /api/jobs/:id/retry`; worker starts/stops cleanly with `index.js`.
  - Added `client/src/WebhookJobsPanel.jsx` and wired into `client/src/App.jsx` & `client/src/style.css`: webhook endpoint + masked secret hint, rotate button with one-time reveal, job queue table (explicitly labeled mock provider), Retry button on `dead` jobs, and `[Webhook]` source badge on orders.
  - Added `server/webhook.test.js` (3 unit tests) and Phase 5 integration test in `server/api.test.js` covering signature/tamper/replay/cross-store rejection, idempotency replay, high-risk vs prepaid queueing, exponential backoff retry (3 attempts, masked phone passed to provider), dead job, and store-scoped manual retry.
  - Verified: `npm test` -> 35/35 pass (1,521 ms); `client` `npm run build` -> pass (517 ms).

## In Progress
- Waiting for user OK on Phase 5 before starting Phase 6.

## Next
- **Phase 6**: Check whether enough real labelled data exists before adding any Python scoring model; otherwise honestly skip training (or ask user) and document the decision & honest rule-baseline criteria.
- **Phase 7**: README (setup, architecture diagram, limitations) and deployment prep.

## Known Issues / Notes
- **Stuck `processing` jobs**: if the Node process crashes hard mid-job while a job is in `status: 'processing'`, a visibility-timeout reaper would be needed in production to reclaim stale `processing` jobs. Simple to note in README limitations / interviews.
- **Point-in-time approximation limitation**: historical CSV scoring uses `earlier.orderedAt < current.orderedAt` because CSV exports here don't include separate `deliveredAt`/`refusedAt` timestamps.
- **Legacy global index in local `rto` DB**: `orderId_1` from Phase 1 still exists on `rto.orders` (and `rto_shield_test.orders`); server warns on startup without dropping anything.
- **Stateless JWT logout**: clears the browser cookie; copied tokens remain valid until `exp` (7 days).
- `npm audit` in `server/` still reports 2 critical advisories in the transitive `mongodb` driver pulled in by `mongoose@^8.9.0`. Left untouched until user approves dependency upgrade.
- `rto_shield_baseline_check` DB (2 synthetic orders from Phase 1 probe) left untouched.
- No rate limiting on `/api/auth/login` or `/api/webhooks/*` yet; note/address in Phase 7 deployment hardening.

## Decisions
- Use a MongoDB-backed atomic job queue (`findOneAndUpdate`) instead of adding Redis/BullMQ — zero extra infrastructure to run or explain for a small D2C app, easy to swap for Redis/SQS later if volume grows.
- Do not duplicate raw phone numbers into the `Job` collection; look up the order at send time and pass only `phoneMasked` to the mock provider.
- Insert `WebhookEvent` with `status: 'processing'` *before* creating the order (unique `{ storeId, eventId }`) so concurrent duplicate retries return `200 { duplicate: true }` safely without double-creating orders or jobs.
- Show webhook signing secret once on generation/rotation; subsequent `GET /api/webhook/settings` returns only `••••<last4>`.
- Never add paid messaging services; mock provider logs masked phones only.
