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
- **Phase 1 — Run with MongoDB, test every endpoint, fix bugs** (`cd45751`):
  - Installed dependencies, fixed validation/error/phone-masking bugs, split into `phone.js`, `models/Order.js`, `app.js`, `index.js`, added unit/API tests, verified in browser by user screenshot (`1`, `32`, `XXXXXX3210`, scores `80` and `100`).
- **Phase 2 — Signup/login, store-scoped orders/history, per-store unique order ID** (complete, awaiting user OK):
  - Added `server/auth.js` (zero extra deps, built on `node:crypto`): async `scrypt` password hashing with random per-user 16-byte salt, `timingSafeEqual` verification, HS256 JWT sign/verify (blocks `alg: none`, checks expiry and signature with `timingSafeEqual`), cookie parser and `HttpOnly; SameSite=Lax` (`Secure` in production) cookie options.
  - Added `server/models/Store.js`: `storeName`, unique lowercase `email`, `passwordHash` (`select: false`), `serializeStore()`.
  - Updated `server/models/Order.js`: added required indexed `storeId`, replaced global `orderId` unique index with compound unique `{ storeId: 1, orderId: 1 }`, added `{ storeId: 1, phone: 1, status: 1 }` index, omitted `storeId` and raw `phone` in `serializeOrder()`.
  - Updated `server/app.js`: `createApp({ jwtSecret })`, `requireAuth` middleware (verifies cookie JWT + confirms store exists in DB), `POST /api/auth/signup`, `POST /api/auth/login` (generic 401 message prevents email enumeration), `POST /api/auth/logout`, `GET /api/auth/me`, and scoped `GET/POST/PATCH /api/orders` by `req.storeId` (cross-store `PATCH` returns `404`). Distinguishes duplicate email vs duplicate store orderId on `11000`.
  - Updated `server/index.js`: enforces `JWT_SECRET` >= 32 chars in production (warns and uses temporary random secret in dev if unset); checks for and warns about the legacy global `orderId_1` index without dropping anything.
  - Updated `server/.env.example` with `JWT_SECRET` placeholder and generation command.
  - Updated `client/src/App.jsx` & `client/src/style.css`: Sign In / Sign Up screen when logged out, store name + Log out button in header, `401` redirects back to login, fixed singular/plural (`1 high-risk order`).
  - Added `server/auth.test.js` (3 unit tests) and updated `server/api.test.js` (7 integration tests covering auth + multi-store isolation on `rto_shield_test_p2`).
  - Verified: `npm test` -> 22/22 pass (1121 ms); `client` `npm run build` -> pass (381 ms); live `node index.js` `/api/health` -> `ok` and unauthenticated `/api/orders` -> `401`.

## In Progress
- Waiting for user OK on Phase 2 before starting Phase 3.

## Next
- **Phase 3**: CSV import of past orders with column mapping, validation, duplicate handling, rejected-row report, and point-in-time historical scoring (only history existing before each order).
- **Phase 4**: Analytics (return rate by pincode and product) and rule backtest (flagged vs refused, missed refusals).
- **Phase 5**: Order webhook with signature checks and idempotency, plus job queue with retries for COD confirmation (mock messaging provider).
- **Phase 6**: Python scoring model only if enough real labelled data; honest comparison against rules.
- **Phase 7**: README (setup, architecture diagram, limitations) and deployment prep.

## Known Issues / Notes
- **Legacy global index in local `rto` DB**: Because Phase 1 created a unique `orderId_1` index in `rto.orders` (and `rto_shield_test.orders`), Mongoose does not drop it automatically. Two different stores won't be able to reuse the same `orderId` on `rto` until you drop `orderId_1` (the server logs a non-destructive warning on startup). Also the 2 Phase 1 test orders in `rto` have no `storeId`, so they won't appear under new store accounts. Left untouched pending user approval.
- **Stateless JWT logout**: `POST /api/auth/logout` clears the browser cookie (`HttpOnly`), which works for normal browser use, but a copied token stays valid until `exp` (7 days) unless we add a server-side session/revocation store later. Good interview trade-off to note.
- `npm audit` in `server/` still reports 2 critical advisories in the transitive `mongodb` driver pulled in by `mongoose@^8.9.0`. Left untouched until user approves dependency upgrade.
- `rto_shield_baseline_check` DB (2 synthetic orders from Phase 1 probe) left untouched.
- `GET /api/orders` caps results at the latest 100 orders (no pagination yet).
- No rate limiting on `/api/auth/login` or CSRF header check yet (mitigated somewhat by `SameSite=Lax` + JSON Content-Type); note for Phase 7 deployment hardening.

## Decisions
- Use Node's built-in `crypto.scrypt` + `createHmac('sha256')` + `timingSafeEqual` for auth instead of adding `bcrypt`/`jsonwebtoken` deps — fewer packages to audit and easy to explain line by line in an interview.
- Never hardcode a fallback JWT secret; fail fast in production and generate an ephemeral random secret in dev with a warning.
- Store auth cookie as `HttpOnly; SameSite=Lax` (`Secure` in production) so client JS cannot read the token (XSS protection).
- Return `404` when a store accesses another store's order `_id` so existence isn't leaked.
- Use `rto_shield_test_p2` for Phase 2 integration tests so Phase 1's `rto_shield_test` DB isn't dropped or altered without permission.
- Never commit `.env` or secrets.
