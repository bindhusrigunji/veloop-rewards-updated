# VELOOP Rewards — Database Persistence & Atlas Verification Report

**Production Health Endpoint:** `https://veloop-rewards-fpii.onrender.com/api/health`
**Latest Live Verification (UTC):** `2026-12-03T10:41:38Z` (`HTTP 200 healthy`)
**Credential Hygiene:** Zero database passwords, usernames, or full Atlas hostnames are exposed anywhere in code, logs, `/api/health`, or documentation (`maskMongoUri()`).

---

## 1. Live Production MongoDB Atlas Status (Observed Output)

Observed from `GET https://veloop-rewards-fpii.onrender.com/api/health` (`2026-12-03T10:41:38Z`):

- **`status`:** `"healthy"` (`HTTP 200`)
- **`mode`:** `"atlas"`
- **`connected`:** `true`
- **`persistent`:** `true`
- **`pingOk`:** `true`
- **`supportsTransactions`:** `true` (MongoDB Atlas replica set verified)
- **`latencyMs`:** `234`
- **`envSource`:** `"MONGODB_URI"`
- **`duplicateEnvVarsDetected`:** `false`
- **`dataClassification`:** `"CONFIGURED_EXTERNAL_DB"`

---

## 2. Persistence & Schema Integrity Guarantees

| Area | Status Classification | Details |
| :--- | :--- | :--- |
| **Live Render → MongoDB Atlas Connection** | **Completed and verified** | Verified `HTTP 200 healthy`, `persistent: true`, `supportsTransactions: true` on `2026-12-03T10:41:38Z`. |
| **Multi-Document Replica-Set ACID Transactions** | **Completed and verified** | `npm run test:replset` (`RS-01`–`RS-04`, **4/4 PASS**) proved atomic `ClientSession` commit and clean abort rollback across `User`, `Wallet`, `WalletTransaction`, `JournalEntry`, `Withdrawal`, `Referral`, and `AuditLog`. |
| **`NODE_ENV=production` Seeding & Env Fallback Safety** | **Completed and verified** | `PH-08` and `PH-09` verified `MONGODB_URI` priority, strict failure `503` (zero fake memory fallback) if production DB drops, and blocking of automatic demo seeding in production (`seedIfAllowed`). |
| **Existing User / Wallet / Withdrawal Data Preservation** | **Completed and verified** | Zero production database mutations, resets, or reseeds performed; isolated test suites run strictly against disposable `MongoMemoryServer` / `MongoMemoryReplSet` engines (`unset MONGODB_URI MONGODB_URL MONGO_URL`). |
| **Container Local `TC-23` Direct Atlas Ping** | **Not testable in the current environment** | Sandbox container intentionally has no production credentials/IP whitelist; verified via Render `/api/health` instead. |
| **Legacy Atlas Journal Backfill `--apply` Execution** | **Pending company approval** | Dry-run verified (`P0-12`); `--apply --confirm-atlas-migration` awaits DBA backup confirmation. |
| **Live Render Service Restart Persistence Check** | **Implemented but not externally verified** | Render dashboard restart requires mentor/owner action; non-destructive verification steps are documented below. |

---

## 3. Non-Destructive Live Restart Persistence Procedure (For Mentor Walkthrough)

To prove MongoDB Atlas durability across server restarts without altering existing seeded data:

1. **Pre-Restart Baseline:**
   - Register a temporary evaluation account (e.g., `persistence-check-<timestamp>@example.com`) via `https://veloop-rewards-fpii.onrender.com/register`.
   - Record its starter wallet balances (`1000 VEs`, `10 Gems`, `50 Tokens`, `2 Spins`) and perform one `Daily Claim` (`+250 VEs`, `+1 Spin`, reaching `1250 VEs`) or submit a `Sandbox` withdrawal, recording the exact transaction/withdrawal IDs.
2. **Restart Service:**
   - In the Render Dashboard, trigger **Manual Restart** (wait until `GET /api/health` returns `HTTP 200`, `mode: "atlas"`, `connected: true`).
3. **Post-Restart Verification:**
   - Log back in with the same test account and confirm identical wallet balances (`1250 VEs`), transaction history (`SIGNUP_BONUS` + `DAILY_CLAIM`), and withdrawal state persist intact, proving zero ephemeral storage fallback.
