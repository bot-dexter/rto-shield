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
- **Phase 4 — Analytics & rule backtest** (complete, awaiting user OK):
  - Added `server/analytics.js`: MongoDB `$facet` aggregation scoped by `storeId` (first stage `$match`) over **all** store orders (not limited to the 100 shown in the list). Computes overall summary, top 50 return rates by `pincode` and `product` (empty product labeled `'(unspecified)'`), and exact confusion-matrix backtest (`flaggedAndRefused`, `flaggedButDelivered`, `missedRefusals`, `passedAndDelivered`, `precision`, `recall`, `smallSampleWarning` when completed `< 30`). Returns `null` instead of inventing `0%` when denominators are zero.
  - Updated `server/app.js`: added `GET /api/analytics?threshold=0..100&payment=ALL|COD|PREPAID` (protected by `requireAuth`, strict validation).
  - Added `client/src/AnalyticsPanel.jsx` and wired into `client/src/App.jsx` & `client/src/style.css`: threshold dropdown (`35`, `60`, `80`), payment filter (`All`, `COD only`, `Prepaid only`), 4 backtest metric cards, plain-English precision/recall sentence, small-sample warning, and pincode/product return-rate tables (`—` when 0 completed orders). Refreshes automatically when orders change.
  - Added `server/analytics.test.js` (3 unit tests — caught and fixed missing `missedRefusals` in `buildBacktest.completed`!) and Phase 4 integration tests in `server/api.test.js` verifying empty store `null` rates, exact confusion matrix at thresholds `60` and `35`, `payment=COD` filter, pincode/product breakdowns, and multi-store isolation.
  - Verified: `npm test` -> 31/31 pass (1,375 ms); `client` `npm run build` -> pass (838 ms).

## In Progress
- Waiting for user OK on Phase 4 before starting Phase 5.

## Next
- **Phase 5**: Order webhook with signature checks and idempotency, plus job queue with retries for COD confirmation (mock messaging provider).
- **Phase 6**: Python scoring model only if enough real labelled data; honest comparison against rules.
- **Phase 7**: README (setup, architecture diagram, limitations) and deployment prep.

## Known Issues / Notes
- **Point-in-time approximation limitation**: historical CSV scoring uses `earlier.orderedAt < current.orderedAt` because CSV exports here don't include separate `deliveredAt`/`refusedAt` timestamps.
- **Legacy global index in local `rto` DB**: `orderId_1` from Phase 1 still exists on `rto.orders` (and `rto_shield_test.orders`); server warns on startup without dropping anything.
- **Stateless JWT logout**: clears the browser cookie; copied tokens remain valid until `exp` (7 days).
- `npm audit` in `server/` still reports 2 critical advisories in the transitive `mongodb` driver pulled in by `mongoose@^8.9.0`. Left untouched until user approves dependency upgrade.
- `rto_shield_baseline_check` DB (2 synthetic orders from Phase 1 probe) left untouched.
- `GET /api/orders` caps displayed orders at latest 100 (`GET /api/analytics` aggregates over all store orders).
- No rate limiting on `/api/auth/login` yet; address in Phase 7 deployment hardening.

## Decisions
- Use a single MongoDB `$facet` aggregation starting with `{ $match: { storeId } }` so analytics scale beyond the 100-order list cap and enforce multi-store isolation in the database query itself.
- Return `null` (rendered as `—`) whenever a rate's denominator is 0, and surface a warning when fewer than 30 completed orders exist.
- Expose `payment` filter (`ALL` / `COD` / `PREPAID`) so users can inspect COD-only backtest performance cleanly (since prepaid orders always score 0).
- Never commit `.env` or secrets. Never invent metrics.
