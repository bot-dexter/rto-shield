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
- **Phase 5 — Signed order webhook, idempotency, and MongoDB job queue with retries (mock provider)** (`76ec64c`).
- **Phase 6 — Conditional Python scoring model: SKIPPED (insufficient real labelled data)** (complete, awaiting user OK):
  - Read-only data-readiness check on local `rto` MongoDB DB found `total: 2`, `pending: 1`, `completed: 1` (`delivered: 0`, `refused: 1`), both `legacy_manual` Phase 1 test orders.
  - Only CSV in the repository is `sample-data/synthetic-orders-sample.csv` (9 synthetic rows).
  - Decision: do **not** train a Python model or report synthetic accuracy metrics. Keep the transparent rule baseline (`server/score.js`) until sufficient real labelled outcomes exist (target: several hundred+ completed real COD orders across both `delivered` and `refused`, evaluated with a strict chronological train/test split and compared honestly against `server/score.js` precision/recall via Phase 4's backtest logic).

## In Progress
- Waiting for user OK on Phase 6 decision before starting Phase 7.

## Next
- **Phase 7**: README (setup, architecture diagram, API overview, limitations, ML data-readiness note) and deployment prep (security headers, basic rate limiting check, production env vars, single-origin static serving or Docker/Render/Atlas guide — no paid services added automatically).

## Known Issues / Notes
- **No ML model yet (intentional)**: gated behind real labelled outcome data.
- **Stuck `processing` jobs**: if the Node process crashes hard mid-job while a job is in `status: 'processing'`, a visibility-timeout reaper would be needed in production to reclaim stale `processing` jobs.
- **Point-in-time approximation limitation**: historical CSV scoring uses `earlier.orderedAt < current.orderedAt` because CSV exports here don't include separate `deliveredAt`/`refusedAt` timestamps.
- **Legacy global index in local `rto` DB**: `orderId_1` from Phase 1 still exists on `rto.orders` (and `rto_shield_test.orders`); server warns on startup without dropping anything.
- **Stateless JWT logout**: clears the browser cookie; copied tokens remain valid until `exp` (7 days).
- `npm audit` in `server/` still reports 2 critical advisories in the transitive `mongodb` driver pulled in by `mongoose@^8.9.0`. Left untouched until user approves dependency upgrade.
- `rto_shield_baseline_check` DB (2 synthetic orders from Phase 1 probe) left untouched.
- No rate limiting on `/api/auth/login` or `/api/webhooks/*` yet; address in Phase 7 deployment hardening.

## Decisions
- Skip Python ML training until real labelled COD outcome data is available; never fabricate accuracy metrics or overfit synthetic rows.
- Use a MongoDB-backed atomic job queue (`findOneAndUpdate`) instead of adding Redis/BullMQ.
- Never duplicate raw phone numbers into `Job` or expose raw phones in API responses, import reports, UI, or logs.
- Never commit `.env` or secrets. Never add paid services without asking.
