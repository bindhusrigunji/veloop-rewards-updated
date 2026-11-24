# VELoop Rewards – Wallet & Payout System

A full-stack MERN (MongoDB, Express.js, React 19, Node.js + TypeScript) fintech rewards wallet, double-entry ledger, sandbox payout disbursement workflow, referral attribution engine, and administrative analytics platform.

> **Environment & Data Classification Notice (`SIMULATED_DEMO_DATA`):**
> - **Hosted Render + MongoDB Atlas:** Render deployment is verified **healthy** with MongoDB Atlas (`connected: true`, `persistent: true`), existing Atlas demo records preserved, and the **`NODE_ENV=production` automatic demo-seeding guard** (`seedIfAllowed` / `seedInitialData`) deployed so demo data is never auto-seeded into production.
> - **Local / Container Sandbox:** When external Atlas credentials are unavailable or not IP-whitelisted inside local/container test runners, the backend falls back in non-production (`NODE_ENV !== 'production'`) to embedded `MongoMemoryServer` (`persistent: false`, `SIMULATED_SANDBOX_FALLBACK`).
> - **Simulation Boundary:** All wallet rewards, payouts, withdrawals, and analytics are strictly **`SIMULATED_DEMO_DATA`**. **Real payment integrations and actual VELOOP production data remain NOT IMPLEMENTED / NOT CONNECTED.**

---

## 1. Architecture Overview

- **Frontend (`/src`)**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, typed Fetch API client (`/src/services/api.ts`), JWT session context (`/src/context/AuthContext.tsx`).
  - **Pages**: Login (`/login`), Register with optional Referral Code (`/register`), Wallet Dashboard with Referral Attribution card (`/wallet`), Payout Redemption (`/payout`), Transaction Ledger History (`/transactions`), Withdrawal History (`/withdrawals`), Admin Console with Interactive Analytics, Referral Funnel & KPIs (`/admin`), and API Reference (`/api-docs`).
- **Backend (`/server` & `/server.ts`)**: Node.js + Express.js REST API mounted alongside Vite middleware in development (`port 3000`).
  - **Database Layer (`/server/db.ts`)**: Connects **Mongoose (`^9.12.1`)** to an external **MongoDB** cluster when `MONGODB_URL` or `MONGODB_URI` is configured and reachable, or falls back automatically to an embedded **`MongoMemoryServer` (`^11.3.0`)** instance (`dbName: 'veloop_rewards'`). Includes URL-safe credential masking (`maskMongoUri`), categorized diagnostics (`errorCategory`), and live database ping health checks (`pingDB()`, surfaced via `GET /api/health`).
  - **Models (`/server/models`)**: `User` (with unique `referralCode` and optional `referredByUserId`), `Wallet`, `WalletTransaction`, `Withdrawal` (with `payoutCurrency`, `providerMode`, `providerReferenceId`, and partial unique `{ userId, idempotencyKey }` index), `PayoutOption`, `AuditLog`, and `Referral`.
  - **Services (`/server/services`)**:
    - `WalletService`: atomic `$inc` mutations, `$gte` debit guards, strict currency allowlist, finite positive amount checks, double-entry `balanceBefore`/`balanceAfter` ledger snapshots.
    - `PayoutService` + `SandboxPaymentProvider` (`/server/services/paymentProvider.ts`): idempotent withdrawal reservation, beneficiary format validation, atomic conditional state transitions (`WS-01`–`WS-06`), simulated sandbox settlement references (`SBX-*`), and automated full-refund reversals.
    - `ReferralService`: unique referral code generation, invite tracking, pre-validated signup attribution, strict self-referral & duplicate-attribution blocking, and zero auto-credited VEs payouts until VELOOP approves reward rules (`rewardRuleStatus: 'PENDING_BUSINESS_RULE'`).
    - `AnalyticsService`: UTC-normalized date filtering, `COMPLETED`-status gating, `ves` vs all-currency count separation, 28 validated schema-backed KPIs (including `KPI-18, 19, 25, 28, 30, 31, 33, 34, 45`), and conflict hygiene scanning.
  - **Middleware (`/server/middleware`)**: JWT bearer verification (`authenticateToken`, enforcing `JWT_SECRET` in `NODE_ENV=production` with ephemeral `randomBytes(32)` fallback in dev/test), RBAC (`requireAdmin`), origin-checked CORS (`CORS_ORIGIN` / `APP_URL`), proxy-aware IP rate limiting (`rateLimiter`), HTTP security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, disabled `X-Powered-By`), strict string/object input validation blocking `$`-prefixed operators, and bounded request payloads (`100kb`).
- **Automated Testing (`/test`) — Latest Verified: `43 PASS · 0 FAIL · 1 NOT_TESTABLE`**:
  - `npm test` (`tsx test/runTests.ts`): 23-case core suite (`TC-01`–`TC-23` -> `22 PASS`, `1 NOT_TESTABLE` (`TC-23` inside container))
  - `npm run test:security` (`tsx test/withdrawalSecurityTests.ts`): 6-case withdrawal concurrency & state-transition suite (`WS-01`–`WS-06` -> `6 PASS`)
  - `npm run test:kpi` (`tsx test/kpiAnalyticsTests.ts`): 6-case KPI accuracy & UTC boundary suite (`KPI-TEST-01`–`KPI-TEST-06` -> `6 PASS`)
  - `npm run test:hardening` (`tsx test/platformHardeningTests.ts`): 9-case referral, payout sandbox provider, DB env precedence/health, security hardening & `NODE_ENV=production` seeding guard suite (`PH-01`–`PH-09` -> `9 PASS`)

### Database & Embedded Storage Behavior (MongoDB, Mongoose & `MongoMemoryServer`)

- **MongoDB & Mongoose:** Stores seven collections (`users`, `wallets`, `wallettransactions`, `withdrawals`, `payoutoptions`, `auditlogs`, `referrals`). Mongoose enforces TypeScript-backed schemas, field validation, unique/partial indexes, and atomic single-document `$gte` + `$inc` balance checks in `WalletService`.
- **External vs. Embedded Connection (`connectDB()` in `/server/db.ts`):**
  - Prioritizes canonical `process.env.MONGODB_URI` first, falling back to `process.env.MONGODB_URL` only when `MONGODB_URI` is unset/empty, and flags duplicate configuration (`duplicateEnvVarsDetected`).
  - Passes the trimmed connection string unchanged to Mongoose (preserving special/percent-encoded characters) while inspecting host, database path, and `authSource` without logging credentials or full URIs.
  - In development/testing (`NODE_ENV !== 'production'`), falls back to `MongoMemoryServer` (`mode: 'embedded'`, `persistent: false`, `dataClassification: 'SIMULATED_SANDBOX_FALLBACK'`) if external Atlas is unconfigured or unreachable.
  - In production (`NODE_ENV === 'production'`), embedded fallback is disabled: if Atlas fails, `GET /api/health` reports HTTP `503` (`mode: 'atlas'`, `connected: false`, `persistent: false`, `errorCategory`, `envSource`) and never claims persistent storage.

See [`Database_design.md`](./Database_design.md) and [`Wallet_Withdrawal_Security.md`](./Wallet_Withdrawal_Security.md) for schema and security audit details.

---

## 2. Core Features

1. **5 Isolated Reward Currencies**: `ves` (Spendable VEs), `sves` (Staked VEs), `gems`, `tokens`, and `spins`.
2. **Double-Entry Wallet Ledger**: Every credit/debit generates a `WalletTransaction` recording `balanceBefore`, `balanceAfter`, `source`, `referenceId`, `status`, and `description`.
3. **Concurrency-Safe Sandbox Payouts & Refunds**:
   - Withdrawals atomically check `{ userId, ves: { $gte: amount } }` and deduct VEs on submission.
   - Partial unique `{ userId, idempotencyKey }` index + rollback compensation prevents parallel duplicate debits.
   - `SandboxPaymentProvider` validates beneficiaries and generates deterministic `SBX-*` simulated references (zero real money transferred).
   - Admin rejections atomically enforce `PENDING/PROCESSING -> REJECTED` once and issue a single `REFUND` credit reversal.
4. **Referral Tracking & Attribution (Zero Unapproved Payouts)**:
   - Every user has a unique `referralCode` (`VEL-...`); signups can optionally link `referredByUserId`.
   - Blocks self-referrals, duplicate attribution, and invalid codes while keeping automatic VEs payouts at `0` (`PENDING_BUSINESS_RULE`) until VELOOP approves reward rules.
5. **Interactive Admin Analytics & KPI Dashboard**:
   - UTC date range presets (`All Time`, `7D`, `30D`, `90D`, custom dates), currency filter, source filter, live search, referral conversion funnel table, user conflict scanner, and CSV exports.

---

## 3. Setup Instructions

### Prerequisites
- Node.js v20+ and npm

### Installation & Local Development
1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (do **not** commit `.env` files):
   - `MONGODB_URI` or `MONGODB_URL` (optional for embedded demo sandbox; required for external persistent MongoDB)
   - `JWT_SECRET` (required `>= 32` characters when `NODE_ENV=production`)
3. Start development server (port 3000):
   ```bash
   npm run dev
   ```
4. Run automated verification suites:
   ```bash
   npm test
   npm run test:security
   npm run test:kpi
   npm run test:hardening
   ```
5. Type-check & production build:
   ```bash
   npm run lint
   npm run build
   ```

### Seeded Sandbox Accounts (Evaluation-Only Demo)
- **Demo User (`demo@veloop.test`)** (`role: 'user'`, Referral Code: `VEL-DEMO01`) and **Demo Admin (`admin@veloop.test`)** (`role: 'admin'`) are pre-seeded in non-production sandboxes and preserved on the evaluation Atlas dataset.
- For security, credentials are **not** published in documentation; use the **1-Click Demo Login (Evaluation-Only Sandbox)** helpers on `/login` (`Demo User` / `Demo Admin`) or register a new test account via `/register`. Disable evaluation quick-login buttons before commercial production deployment.

### Production Persistence & Render Deployment (MongoDB Atlas)
The hosted Render deployment is verified connected to **MongoDB Atlas** (`healthy`, `connected: true`, `persistent: true`) with existing Atlas `SIMULATED_DEMO_DATA` records preserved and the `NODE_ENV=production` demo-seeding guard active. To replicate or maintain deployment:
1. Provision a MongoDB Atlas cluster and database user with read/write privileges on `veloop`.
2. In **MongoDB Atlas -> Network Access**, allowlist Render's outbound static IPs (or establish Private Link / VPC peering).
3. In **Render -> Service -> Environment**, configure:
   - `NODE_ENV=production`
   - `MONGODB_URI=mongodb+srv://<db_user>:<db_password>@<cluster-host>/<db_name>?retryWrites=true&w=majority` (avoid leaving a duplicate stale `MONGODB_URL`)
   - `JWT_SECRET=<cryptographically-random-string-at-least-32-chars>`
   - `APP_URL=https://veloop-rewards-fpii.onrender.com` (plus `CORS_ORIGIN` if an external frontend domain is used)
4. Verify `GET /api/health` returns `database.mode: "atlas"`, `database.connected: true`, `database.persistent: true`, and `database.pingOk: true`. Note that real payment integrations and actual VELOOP production data feeds remain **NOT IMPLEMENTED / NOT CONNECTED**.

---

## 4. Deliverables Index

| Deliverable | Description |
| :--- | :--- |
| `README.md` | Project overview, setup instructions, architecture, and deliverables index |
| `FINAL_PROJECT_AUDIT.md` | Comprehensive audit of features, test suites (`43 PASS`), DB/Render status, risks, KPIs & readiness |
| `Wallet_Withdrawal_Security.md` | Security audit of wallet integrity, withdrawal state transitions, and hardening controls |
| `TEST_EVIDENCE_REPORT.md` | Genuine automated test execution evidence (`43 PASS, 0 FAIL, 1 NOT_TESTABLE`) and build/lint results |
| `Test_Execution_Report.md` | Historical `2026-11-19` `npm test` snapshot preserved with superseding status notice |
| `Test_cases.md` | 23-case core test specification (`TC-01`–`TC-23`) |
| `Database_design.md` | MongoDB schemas (`7` collections), indexes, seeding guard, and Conflicting User Records strategy |
| `ER_Relationship_Validation.md` | Entity-Relationship audit (`7` collections), PK/FK checks, and remaining roadmap items |
| `KPI_Validation_Report.md` | Validation audit of all 46 KPIs (`28 Validated`, `12 Needs Business Confirmation`, `6 Not Testable`) |
| `Analytics_Specification.md` | Wallet, Rewards, Withdrawal, and Referral analytics separating `SIMULATED_DEMO_DATA` vs missing production data |
| `Production_Integration_Roadmap.md` | Phased roadmap from current `SIMULATED_DEMO_DATA` sandbox to live VELOOP production integration |
