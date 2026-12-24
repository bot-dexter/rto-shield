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
- **Phase 1 — Run with MongoDB, test every endpoint, fix bugs** (`cd45751`).
- **Phase 2 — Signup/login, store-scoped orders/history, per-store unique order ID** (`75ce269`).
- **Phase 3 — CSV import with column mapping, validation, duplicate handling, rejected-row report, and point-in-time scoring** (complete, awaiting user OK):
  - Updated `server/models/Order.js`: added optional `product`, `source` (`'manual' | 'csv'`), `orderedAt` (Date), and index `{ storeId: 1, orderedAt: -1 }`.
  - Added `server/csv.js`: zero-dependency RFC 4180 CSV parser (UTF-8 BOM, CRLF/LF, quoted commas, escaped `""`, multiline quoted fields, unclosed-quote error), strict calendar-valid `parseOrderDate` (ISO + Indian `DD/MM/YYYY` and `DD-MM-YYYY`), and `suggestMapping` (normalizes spaces/hyphens/underscores).
  - Added `server/csvImport.js`: validates required/optional column mappings against CSV headers, limits imports to `5000` rows, validates fields (`orderId`, `phone`, `address`, `pincode`, `amount`, `payment`, `status`, `orderedAt`), catches both in-CSV and existing-DB duplicates per store, sorts valid candidates chronologically ascending, loads existing completed history per store/phone, and scores each order using **only** completed orders with strictly earlier `orderedAt` (no future leakage). Never includes raw phone numbers in `rejectedRows`.
  - Updated `server/app.js`: added `POST /api/orders/import` (2 MB JSON body limit for CSV endpoint only; other routes stay at 100 KB), accepted optional `product` on `POST /api/orders`, sorted `GET /api/orders` by `{ orderedAt: -1, createdAt: -1 }`, and added `413` handling for oversized payloads.
  - Added `client/src/ImportPanel.jsx` and wired into `client/src/App.jsx` & `client/src/style.css`: file picker, auto-mapped column dropdowns, import report table (imported / duplicates / rejected / warnings / rejected rows), optional `product` input on manual form, displays `product`, `orderedAt`, and `[CSV]` badge on orders, plus a button to download the synthetic sample CSV.
  - Added `sample-data/synthetic-orders-sample.csv` (clearly labeled synthetic sample with fake `90000xxxxx` phone numbers, out-of-order dates, 1 duplicate, and 2 invalid rows).
  - Added `server/csv.test.js` (4 unit tests) and Phase 3 integration test in `server/api.test.js` verifying out-of-order point-in-time scoring, no future leakage, existing DB history boundaries, duplicate detection, rejected row numbers with no raw phone leak, and multi-store isolation.
  - Verified: `npm test` -> 27/27 pass (930 ms); `client` `npm run build` -> pass (408 ms).

## In Progress
- Waiting for user OK on Phase 3 before starting Phase 4.

## Next
- **Phase 4**: Analytics (return rate by pincode and product) and rule backtest (how many flagged orders were actually refused, plus how many refusals were missed).
- **Phase 5**: Order webhook with signature checks and idempotency, plus job queue with retries for COD confirmation (mock messaging provider).
- **Phase 6**: Python scoring model only if enough real labelled data; honest comparison against rules.
- **Phase 7**: README (setup, architecture diagram, limitations) and deployment prep.

## Known Issues / Notes
- **Point-in-time approximation limitation**: historical scoring uses `earlier.orderedAt < current.orderedAt` because CSV exports here don't include separate `deliveredAt`/`refusedAt` timestamps. In production, a courier often marks an order as RTO days after placement, so an order placed the next day wouldn't actually know about yesterday's refusal yet. Documented clearly in API warnings and here.
- **Legacy global index in local `rto` DB**: `orderId_1` from Phase 1 still exists on `rto.orders` (and `rto_shield_test.orders`); server warns on startup without dropping anything.
- **Stateless JWT logout**: clears the browser cookie; copied tokens remain valid until `exp` (7 days).
- `npm audit` in `server/` still reports 2 critical advisories in the transitive `mongodb` driver pulled in by `mongoose@^8.9.0`. Left untouched until user approves dependency upgrade.
- `rto_shield_baseline_check` DB (2 synthetic orders from Phase 1 probe) left untouched.
- `GET /api/orders` caps displayed orders at latest 100 (Phase 4 analytics will aggregate over **all** store orders in MongoDB, not just the 100 displayed).
- No rate limiting on `/api/auth/login` yet; address in Phase 7 deployment hardening.

## Decisions
- Send `{ csvText, mapping }` as JSON to `POST /api/orders/import` (2 MB limit scoped to that route) instead of adding `multer`/multipart dependencies.
- Keep CSV parser zero-dependency (`server/csv.js`) and ~130 lines total so every edge case is easy to explain in an interview.
- Use `parseOrderDate` with explicit UTC calendar round-trip check so invalid dates like `31/02/2026` are rejected instead of rolling over.
- Separate `sample-data/synthetic-orders-sample.csv` and label synthetic data explicitly everywhere.
- Never commit `.env` or secrets. Never include raw phone numbers in import reports or logs.
