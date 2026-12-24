# RTO Shield — Progress

Last updated: 2026-12-24
Project root: `D:\rto-shield\rto-shield` (inside workspace `D:\rto-shield`)

## Environment Notes
- Node.js: `v26.13.1` at `C:\Users\HP\AppData\Local\node-lts\node.exe` (not on default shell `PATH`; prepend `C:\Users\HP\AppData\Local\node-lts` in PowerShell when running `node`/`npm`).
- npm: `11.20.0` at `C:\Users\HP\AppData\Local\node-lts\npm.cmd`.
- MongoDB: Server `8.2` installed and running as Windows service `MongoDB` on `mongodb://127.0.0.1:27017`.
- Python: `Python 3.13` available (`C:\Users\HP\AppData\Local\Programs\Python\Python313\python.exe`).

## Done
- Audited all original files in `server/` and `client/`.
- Initialized git repository in `D:\rto-shield\rto-shield` (branch `main`).
- **Phase 1 — Run with MongoDB, test every endpoint, fix bugs** (complete, awaiting user OK):
  - Installed `server` and `client` npm dependencies (`server/package-lock.json`, `client/package-lock.json`).
  - Replicated baseline bugs against local MongoDB 8.2 (`rto_shield_baseline_check`): raw phone leaked in JSON, whitespace-only address accepted (201), malformed JSON returned 500, `PATCH` with no body returned 500, `PATCH` 404 returned `null` body, `PATCH` accepted missing `status`.
  - Split server cleanly into:
    - `server/phone.js` — `normalizePhone`, `isValidPhone`, `maskPhone`
    - `server/models/Order.js` — Mongoose schema with `trim`, finite `amount >= 1`, required `status`/`score`/`level`, and `serializeOrder` (omits raw `phone`, exposes `phoneMasked`)
    - `server/app.js` — Express app factory `createApp()` with `GET /api/health`, validated `POST /api/orders`, filtered `GET /api/orders`, validated `PATCH /api/orders/:id`, JSON 404 fallback, clean error middleware (`entity.parse.failed` -> 400, `11000` -> 409)
    - `server/index.js` — thin entrypoint loading `.env` via Node's built-in `process.loadEnvFile`, reading `PORT`/`MONGO_URL`, graceful `SIGINT`/`SIGTERM` shutdown
    - `server/.env.example` — safe placeholder env template
  - Made `server/score.js` defensive against missing/non-string address/pincode and `NaN` amount without changing rule weights.
  - Updated `client/src/App.jsx` and `client/src/style.css`: numeric `amount` input, `loading`/`busy` states, only sets `Content-Type` header when sending JSON body, displays `payment` and `phoneMasked`, clarifies return rate covers loaded latest orders.
  - Added tests:
    - `server/score.test.js` (9 unit tests covering all scoring branches and edge cases)
    - `server/phone.test.js` (3 unit tests covering normalization, validation, masking)
    - `server/api.test.js` (10 integration tests against `rto_shield_test` using synthetic data; deletes only its own created records)
  - Verified: `npm test` -> 22/22 pass (673ms); `client` `npm run build` -> pass (365ms); `node index.js` `/api/health` -> `{"status":"ok","db":"connected"}`.
  - Updated `.gitignore` to ignore `dist`.

## In Progress
- Waiting for user OK on Phase 1 before starting Phase 2.

## Next
- **Phase 2**: Signup and login (hashed passwords, secure sessions or JWT), store-scoped orders and history, order ID unique per store.
- **Phase 3**: CSV import of past orders with column mapping, validation, duplicate handling, rejected-row report, point-in-time historical scoring.
- **Phase 4**: Analytics (return rate by pincode and product) and rule backtest (flagged vs refused, missed refusals).
- **Phase 5**: Order webhook with signature checks and idempotency, plus job queue with retries for COD confirmation (mock messaging provider).
- **Phase 6**: Python scoring model only if enough real labelled data; honest comparison against rules.
- **Phase 7**: README (setup, architecture diagram, limitations) and deployment prep.

## Known Issues / Notes
- **Auth not yet implemented** (Phase 2): do not deploy publicly or load real customer data yet.
- `npm audit` in `server/` reports 2 critical advisories in the transitive `mongodb` driver pulled in by `mongoose@^8.9.0` (SRV validation, timeout reply exposure, OIDC env confusion). Not changed in Phase 1 to avoid unrequested dependency upgrades; worth upgrading `mongoose` carefully when preparing deployment or if user approves.
- `GET /api/orders` caps results at the latest 100 orders (no pagination yet).
- Note: a tiny throwaway baseline probe DB `rto_shield_baseline_check` had 2 synthetic orders inserted during the initial baseline check before switching to `rto_shield_test`. Left untouched (never deleting DB data without asking).
- `server/package.json` still has placeholder `test:unit` script alongside `test` (all 22 tests).
- Minor warning on `client` `npm install`: `esbuild@0.25.12` postinstall script not yet covered by npm `allowScripts`, though `vite build` works normally.

## Decisions
- Keep code simple, small, and easy to explain in an interview.
- Use Node's built-in `node --test` runner and `process.loadEnvFile` (zero extra deps).
- Use `Promise.all([countDocuments, countDocuments])` for refused/delivered history counts — clear and avoids loading full past order documents.
- Store normalized phone in MongoDB for accurate matching (`+91 98765-43210` == `09876543210` == `9876543210`), and mask phone numbers (`phoneMasked`) in all API responses, UI screens, and error logs.
- Test DB (`rto_shield_test`) cleans up only the synthetic order IDs created during each test run — never calls `dropDatabase()`.
- Keep double-nested project root `D:\rto-shield\rto-shield` as-is to avoid moving user files unexpectedly.
- Never commit `.env` or secrets.
