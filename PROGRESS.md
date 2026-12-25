# RTO Shield — Progress

Last updated: 2026-12-25
Project root: `D:\rto-shield\rto-shield` (inside workspace `D:\rto-shield`)
GitHub: https://github.com/bot-dexter/rto-shield
Live URL: https://rto-shield-zshf.onrender.com (Render Free `$0/mo` Docker + MongoDB Atlas `Cluster0` M0 Free)

## Environment Notes
- Node.js: `v26.13.1` at `C:\Users\HP\AppData\Local\node-lts\node.exe` (not on default shell `PATH`; prepend `C:\Users\HP\AppData\Local\node-lts` in PowerShell when running `node`/`npm`).
- npm: `11.20.0` at `C:\Users\HP\AppData\Local\node-lts\npm.cmd`.
- Local MongoDB: Server `8.2` running on `mongodb://127.0.0.1:27017`.
- Production: Render Free Web Service (Docker) + MongoDB Atlas M0 Free (`Cluster0`, MongoDB 8.0.40). Secrets stored in Render Environment Variables only (`MONGO_URL`, `JWT_SECRET`).

## Done
- **Phase 1 — Run with MongoDB, test every endpoint, fix bugs** (`cd45751`).
- **Phase 2 — Signup/login, store-scoped orders/history, per-store unique order ID** (`75ce269`).
- **Phase 3 — CSV import with column mapping, validation, duplicate handling, rejected-row report, and point-in-time scoring** (`b485476`).
- **Phase 4 — Analytics & rule backtest** (`f529107`).
- **Phase 5 — Signed order webhook, idempotency, and MongoDB job queue with retries (mock provider)** (`76ec64c`).
- **Phase 6 — Conditional Python scoring model: SKIPPED (insufficient real labelled data)** (`5a77600`).
- **Phase 7 — README, architecture diagram, Dockerfile, security headers, and rate limiting** (`5357171`).
- **Mongoose upgrade & UI polish** (`7d56a52`): `mongoose` `^9.13.6` (`npm audit`: **0 vulnerabilities**), fixed `{ new: true }` deprecation, polished `client/src/style.css`.
- **Stale `processing` job recovery & GitHub push** (`403965e`):
  - Added `lockedAt` (indexed with `status`) to `server/models/Job.js` and `reclaimStaleJobs()` in `server/queue.js` (60s visibility timeout; re-queues retryable jobs, marks exhausted jobs `dead`, ignores fresh active jobs). Runs immediately on worker startup and before each tick.
  - Verified locally: `npm test` -> **37/37 pass** (3,300 ms); `client` `npm run build` -> pass (955 ms); secret/PII history scan clean.
  - Pushed `main` to https://github.com/bot-dexter/rto-shield.
- **Live deployment & end-to-end verification (11/11 checks passed on `https://rto-shield-zshf.onrender.com`)**:
  - First Render deploy failed on Atlas connection; fixed by Atlas Network Access / credentials config and redeployed cleanly.
  - Verified with synthetic run `LIVE-1798219960416` (`@example.test` emails, fake `90000xxxxx` phones, zero secrets printed):
    1. `GET /api/health` -> `200 {"status":"ok","db":"connected"}` + `nosniff`, `DENY`, `no-referrer`.
    2. `GET /` serves built React SPA (`200`).
    3. Unknown `/api/*` returns JSON `404`.
    4. Unauthenticated `/api/orders` returns `401`.
    5. Signup (2 synthetic stores) sets `HttpOnly; Secure; SameSite=Lax` cookie.
    6. `GET /api/auth/me` authenticates via `Secure` cookie.
    7. CSV import (out-of-order dates, 1 duplicate, 2 invalid rows) -> `3` imported, `1` duplicate, `2` rejected, no raw phone leak, point-in-time scores `20 / 60 / 60`, `phoneMasked: XXXXXX0777`.
    8. `GET /api/analytics?threshold=60` -> `completed=2`, `returnRate=50%`, exact backtest counts.
    9. Signed webhook rejected bad/cross-store signatures (`401`), accepted valid high-risk COD order (`201`, `jobEnqueued: true`), returned `200 { duplicate: true }` on idempotency replay.
    10. Live background worker processed confirmation job to `sent` (`mock_ff4ae27ed85d`, `attempts=1`).
    11. Multi-store isolation: Store B created same `orderId` (`201`), got `404` on cross-store `PATCH`, saw zero history/analytics/job leak.

## In Progress
- All requested steps (1–5) complete!

## Known Issues / Notes
- **Render free tier cold starts**: sleeps after 15 minutes of inactivity; first request wakes up in ~30–60s.
- **Synthetic live verification records**: run `LIVE-1798219960416` left 2 synthetic `@example.test` stores (`Synthetic Live A/B ...`) and 5 synthetic orders in Atlas `Cluster0` (`rto` DB). Left untouched — user can remove them in Atlas Data Explorer whenever desired.
- **Local throwaway DB/index**: local `rto_shield_baseline_check` DB and legacy `orderId_1` index on local `rto.orders` remain untouched pending user approval.
- **Not yet done for real customers**: real messaging provider (paid), real labelled COD dataset for Phase 6 ML comparison, Redis/edge rate limiting for multi-instance scaling, and server-side JWT revocation list.

## Decisions
- Keep deployment 100% free tier (Atlas M0 Free + Render Free Docker) — zero paid services added.
- Never commit `.env`, Atlas URIs, passwords, JWT secrets, or real customer data.
- Never invent metrics or live results — only report checks actually executed and observed.
