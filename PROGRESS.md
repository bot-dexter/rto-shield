# RTO Shield — Progress

Last updated: 2026-12-25
Project root: `D:\rto-shield\rto-shield` (inside workspace `D:\rto-shield`)

## Environment Notes
- Node.js: `v26.13.1` at `C:\Users\HP\AppData\Local\node-lts\node.exe` (not on default shell `PATH`; prepend `C:\Users\HP\AppData\Local\node-lts` in PowerShell when running `node`/`npm`).
- npm: `11.20.0` at `C:\Users\HP\AppData\Local\node-lts\npm.cmd`.
- MongoDB: Server `8.2` installed and running as Windows service `MongoDB` on `mongodb://127.0.0.1:27017`.
- Python: `Python 3.13` available (`C:\Users\HP\AppData\Local\Programs\Python\Python313\python.exe`).

## Done
- **Phase 1 — Run with MongoDB, test every endpoint, fix bugs** (`cd45751`).
- **Phase 2 — Signup/login, store-scoped orders/history, per-store unique order ID** (`75ce269`).
- **Phase 3 — CSV import with column mapping, validation, duplicate handling, rejected-row report, and point-in-time scoring** (`b485476`).
- **Phase 4 — Analytics & rule backtest** (`f529107`).
- **Phase 5 — Signed order webhook, idempotency, and MongoDB job queue with retries (mock provider)** (`76ec64c`).
- **Phase 6 — Conditional Python scoring model: SKIPPED (insufficient real labelled data)** (`5a77600`).
- **Pre-deploy hardening (stale `processing` job recovery)**:
  - Added `lockedAt` (indexed with `status`) to `server/models/Job.js` and `reclaimStaleJobs()` in `server/queue.js` (60s visibility timeout; re-queues jobs with remaining attempts, marks exhausted jobs `dead`, leaves active jobs untouched). `startWorker()` runs `reclaimStaleJobs()` immediately on startup and on every tick.
  - Reset `lockedAt: null` on manual `POST /api/jobs/:id/retry` in `server/app.js`.
  - Added `reclaimStaleJobs` integration test in `server/api.test.js`.
  - Verified: `npm test` -> **37/37 pass** (3,300 ms); `client` `npm run build` -> pass (955 ms); secret/PII history scan clean (only `<user>:<password>` doc placeholder, synthetic `90000xxxxx`/`9876543210` phones, and `@example.test` emails).
- **Post-Phase 7 hardening & polish** (`7d56a52`):
  - Upgraded `mongoose` from `^8.9.0` (resolved `8.24.15`) to `^9.13.6` (`npm audit`: **0 vulnerabilities**). Replaced deprecated `{ new: true }` with `{ returnDocument: 'after' }` in `server/app.js` and `server/queue.js`.
  - Polished `client/src/style.css` (card surfaces, clean dark/light theme tokens, pill status badges, tabular numbers, responsive form/panel layout).
- **Phase 7 — README, architecture diagram, limitations, and deployment prep** (`5357171`).
  - Added `server/rateLimit.js`: zero-dependency fixed-window in-memory rate limiter with memory pruning and `Retry-After` header, applied to `/api/auth/signup` and `/api/auth/login`.
  - Updated `server/app.js`: disabled `x-powered-by`, added `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, optional `trustProxy`, and single-origin static serving of `client/dist` (with Express 5 `/{*splat}` SPA fallback after `/api` JSON 404).
  - Updated `server/index.js`: auto-enables `clientDistDir` and `trustProxy` when `NODE_ENV=production` and `client/dist/index.html` exists; adds 5s forced exit timeout to graceful shutdown.
  - Added `Dockerfile` (multi-stage `node:22-alpine`, non-root `USER node`, `/api/health` `HEALTHCHECK`) and `.dockerignore`.
  - Updated `server/.env.example` with `NODE_ENV`.
  - Rewrote `README.md` with overview, Mermaid architecture diagram, data model summary, local setup, API endpoint table, testing instructions, single-origin Docker & PaaS deployment guides, legacy index migration note, and honest limitations.
  - Added `server/rateLimit.test.js` (1 unit test) and security-header assertions in `server/api.test.js`.
  - Verified: `npm test` -> **36/36 pass** (1,443 ms); `client` `npm run build` -> pass (483 ms); `NODE_ENV=production` smoke test on port `4007` -> `/api/health` `200` + `nosniff`, `/` `200`, `/dashboard` `200` (SPA fallback), `/api/nope` `404`.

## In Progress
- Complete and polished; ready for optional local DB index cleanup or live deployment.

## Next (Optional Future Improvements)
- Drop the legacy global `orderId_1` index on local `rto` DB if using multiple stores locally (and clean up `rto_shield_baseline_check` if desired — user approval required before deleting data).
- Add a visibility-timeout reaper for stale `processing` jobs if deploying multi-worker or high-reliability queues.
- Swap the in-memory auth rate limiter for Redis/edge rate limiting when scaling beyond 1 Node instance.
- Collect real labelled COD delivery outcomes before revisiting a Phase 6 Python model (chronological split, honest comparison against `server/score.js`).

## Known Issues / Notes
- `rto_shield_baseline_check` DB (2 synthetic orders from Phase 1 probe) and Phase 1 orders in `rto` were left untouched.
- Docker binary is not installed on this machine, so `Dockerfile` was carefully authored but not built locally (`docker build` not run here).
- No real customer data in the repo; only `sample-data/synthetic-orders-sample.csv` (clearly labeled synthetic).
- No `.env` or secrets committed.

## Decisions
- Keep every module minimal, readable, and dependency-light so the entire codebase is easy to explain in an interview.
- Serve built `client/dist` from Express in production (single origin) so `HttpOnly; SameSite=Lax` cookies work seamlessly without CORS complexity.
- Never invent ML metrics, real-world RTO savings, or live messaging claims.
