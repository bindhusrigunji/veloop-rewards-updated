# VELoop Rewards – Wallet & Payout System

A full-stack MERN (MongoDB, Express.js, React 19, Node.js + TypeScript) fintech rewards wallet, double-entry ledger, sandbox payout disbursement workflow, referral attribution engine, and administrative analytics platform.

> **Environment, Verification & Data Classification Notice (`SIMULATED DEMO`):**
> - **GitHub & Live Hosted Deployment:** Source target [`https://github.com/bindhusrigunji/veloop-rewards-updated`](https://github.com/bindhusrigunji/veloop-rewards-updated) (`main`, remote HEAD baseline `4dd533c`); live Render service [`https://veloop-rewards-fpii.onrender.com/`](https://veloop-rewards-fpii.onrender.com/) verified `HTTP 200 healthy` (`2026-12-03T10:41:38Z`) with MongoDB Atlas (`connected: true`, `persistent: true`, `supportsTransactions: true`), existing Atlas demo records preserved, and the **`NODE_ENV=production` automatic demo-seeding guard** (`seedIfAllowed` / `seedInitialData`) active.
> - **Verified Baseline & UI Status:** `66 PASS · 0 FAIL · 1 NOT_TESTABLE` (`TC-23` inside container) across 7 automated suites (`npm run test:e2e` with `5` E2E cases), `0` TS errors, `1` transitive high `bun audit` advisory (`ws@8.22.2` under unused `@google/genai`, zero WebSocket servers in app). Mobile responsive fixes (`375px` drawer, filter grids, scrollable modals) are **`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION`**, and live Admin UI manual walkthrough is **`BLOCKED_PENDING_AUTHORIZED_ADMIN`**.
> - **Simulation & Production Boundaries:** Payments execute strictly via `SandboxPaymentProvider` (`SIMULATED DEMO`, zero real money); RazorpayX/Cashfree/PayPal adapters fail closed (`503`) without merchant secrets; S2S telemetry ingestion (`AdRevenue`, `SessionLogs`, `TaskEvents`, `FeatureEvents`) validates/deduplicates safely with `productionFeedConnected: false` and zero automatic wallet credits until `BUSINESS_RULES_PENDING_APPROVAL.md` rules are approved.

---

## 1. Architecture Overview

- **Frontend (`/src`)**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, typed Fetch API client (`/src/services/api.ts`), JWT session context (`/src/context/AuthContext.tsx`).
  - **Pages**: Login (`/login`), Register with optional Referral Code (`/register`), Wallet Dashboard with Referral Attribution card (`/wallet`), Payout Redemption (`/payout`), Transaction Ledger History (`/transactions`), Withdrawal History (`/withdrawals`), Admin Console with Interactive Analytics, Referral Funnel & KPIs (`/admin`), and API Reference (`/api-docs`).
- **Backend (`/server` & `/server.ts`)**: Node.js + Express.js REST API mounted alongside Vite middleware in development (`port 3000`).
  - **Database Layer (`/server/db.ts`)**: Connects **Mongoose (`^9.12.1`)** to an external **MongoDB** cluster when `MONGODB_URL` or `MONGODB_URI` is configured and reachable, or falls back automatically to an embedded **`MongoMemoryServer` (`^11.3.0`)** instance (`dbName: 'veloop_rewards'`). Includes URL-safe credential masking (`maskMongoUri`), categorized diagnostics (`errorCategory`), and live database ping health checks (`pingDB()`, surfaced via `GET /api/health`).
  - **Models (`/server/models`)**: `User` (with unique `referralCode`, `referredByUserId`, `tokenVersion`, `failedLoginAttempts`, and `lockUntil`), `Wallet` (with `lastDailyClaimAt` cooldown lock), `WalletTransaction` (with `journalGroupId` and `referenceType`), `JournalEntry` (`journalentries`, balanced `DEBIT`/`CREDIT` legs per currency and `journalGroupId`), `Withdrawal` (with `payoutCurrency` across `INR`/`USD`/`EUR`, `providerMode`, `providerReferenceId`, and partial unique `{ userId, idempotencyKey }` index), `PayoutOption`, `AuditLog`, `Referral`, and `IdempotencyLock` (`idempotencylocks`).
  - **Services (`/server/services` & `/server/utils/dbTransaction.ts`)**:
    - `WalletService` + `JournalService`: atomic upsert `getWallet`, `$inc` + `$gte` debit guards, atomic `lastDailyClaimAt` claim lock, strict currency allowlist, finite positive amount checks, `balanceBefore`/`balanceAfter` ledger snapshots, and balanced double-entry `JournalEntry` pairs per `(journalGroupId, currency)` backed by `runInTransaction` Mongoose `ClientSession` support (with automatic compensating rollbacks when running on standalone MongoDB nodes).
    - `PayoutService` + `SandboxPaymentProvider` (`/server/services/paymentProvider.ts`): replica-set transactional or standalone `IdempotencyLock`-guarded withdrawal reservation, beneficiary format validation, atomic conditional state transitions (`WS-01`–`WS-07`, rolling back status and refunds if audit logging fails), simulated sandbox settlement references (`SBX-*`), and automated full-refund reversals.
    - `ReferralService`: unique referral code generation, invite tracking, pre-validated signup attribution, strict self-referral & duplicate-attribution blocking, and zero auto-credited VEs payouts until VELOOP approves reward rules (`rewardRuleStatus: 'PENDING_BUSINESS_RULE'`).
    - `AnalyticsService`: UTC-normalized date filtering, `COMPLETED`-status gating, `ves` vs all-currency count separation, per-currency `KPI-40` approved payout totals (`INR`/`USD`/`EUR`), 28 validated schema-backed KPIs (including `KPI-18, 19, 25, 28, 30, 31, 33, 34, 45`), and conflict hygiene scanning.
  - **Middleware & Utilities (`/server/middleware`, `/src/utils/csvExport.ts`)**: JWT bearer verification (`authenticateToken`, verifying `tokenVersion` revocation and enforcing `JWT_SECRET` in `NODE_ENV=production` with ephemeral `randomBytes(32)` fallback in dev/test), RBAC (`requireAdmin` + `PATCH /api/admin/users/:id/status`), origin-checked CORS (`CORS_ORIGIN` / `APP_URL`), proxy-aware IP rate limiting (`rateLimiter` across auth, daily claim, fortune wheel, referral validation, withdrawals, and admin routes), failed-login temporary lockout (`5` attempts), password strength enforcement (`8–128` chars + mixed case + digit), HTTP security headers, strict string/object input validation blocking `$`-prefixed operators, bounded request payloads (`100kb`), and CSV spreadsheet formula-injection sanitization (`/src/utils/csvExport.ts`).
- **Automated Testing (`/test`) — `66 PASS · 0 FAIL · 1 NOT_TESTABLE`**:
  - `npm test` (`tsx test/runTests.ts`): 23-case core suite (`22 PASS`, `TC-23` `NOT_TESTABLE` inside container)
  - `npm run test:security` (`tsx test/withdrawalSecurityTests.ts`): 7-case withdrawal concurrency & rollback suite (`7 PASS`: `WS-01`–`WS-07`)
  - `npm run test:kpi` (`tsx test/kpiAnalyticsTests.ts`): 7-case KPI accuracy & UTC boundary suite (`7 PASS`: `KPI-TEST-01`–`KPI-TEST-07`)
  - `npm run test:hardening` (`tsx test/platformHardeningTests.ts`): 9-case referral, payout sandbox, DB env precedence/health, security & `NODE_ENV=production` seeding guard suite (`9 PASS`: `PH-01`–`PH-09`)
  - `npm run test:p0` (`tsx test/p0ReliabilitySecurityTests.ts`): 12-case Phase P0 double-entry journal, signup ledger, concurrency, rollback reliability, auth revocation/lockout, CSV sanitization, admin payout/audit pagination & legacy migration suite (`12 PASS`: `P0-01`–`P0-12`)
  - `npm run test:replset` (`tsx test/replicaSetTransactionTests.ts`): 4-case isolated `MongoMemoryReplSet` `ClientSession` commit/abort suite (`4 PASS`: `RS-01`–`RS-04`)
  - `npm run test:e2e` (`tsx test/e2eWorkflowAndIntegrationTests.ts`): 5-case full 12-step financial lifecycle, admin RBAC, fail-closed payment gateway/HMAC webhook & `VELOOP_PRODUCTION` telemetry-gate S2S ingestion suite (`5 PASS`: `E2E-01`–`E2E-05`)

### Database & Embedded Storage Behavior (MongoDB, Mongoose & `MongoMemoryServer`)

- **MongoDB & Mongoose:** Stores nine collections (`users`, `wallets`, `wallettransactions`, `journalentries`, `withdrawals`, `payoutoptions`, `auditlogs`, `referrals`, `idempotencylocks`). Mongoose enforces TypeScript-backed schemas, field validation, unique/partial indexes, `runInTransaction` Mongoose `ClientSession` transactions where replica sets/Atlas are active, and atomic single-document `$gte` + `$inc` balance checks in `WalletService`.
- **External vs. Embedded Connection (`connectDB()` in `/server/db.ts`):**
  - Prioritizes canonical `process.env.MONGODB_URI` first, falling back to `process.env.MONGODB_URL` only when `MONGODB_URI` is unset/empty, and flags duplicate configuration (`duplicateEnvVarsDetected`).
  - Passes the trimmed connection string unchanged to Mongoose (preserving special/percent-encoded characters) while inspecting host, database path, and `authSource` without logging credentials or full URIs.
  - In development/testing (`NODE_ENV !== 'production'`), falls back to `MongoMemoryServer` (`mode: 'embedded'`, `persistent: false`, `dataClassification: 'SIMULATED_SANDBOX_FALLBACK'`) if external Atlas is unconfigured or unreachable.
  - In production (`NODE_ENV === 'production'`), embedded fallback is disabled: if Atlas fails, `GET /api/health` reports HTTP `503` (`mode: 'atlas'`, `connected: false`, `persistent: false`, `errorCategory`, `envSource`) and never claims persistent storage.

See [`Database_design.md`](./Database_design.md) and [`Wallet_Withdrawal_Security.md`](./Wallet_Withdrawal_Security.md) for schema and security audit details.

---

## 2. Core Features

1. **5 Isolated Reward Currencies**: `ves` (Spendable VEs), `sves` (Staked VEs), `gems`, `tokens`, and `spins`.
2. **Double-Entry Wallet & Journal Ledger**: Every credit/debit generates a `WalletTransaction` (`balanceBefore`, `balanceAfter`, `journalGroupId`, `referenceType`) paired with balanced `JournalEntry` DEBIT/CREDIT legs per currency across user and platform accounts (`PLATFORM:REWARD_ISSUANCE`, `PLATFORM:ESCROW_LIABILITY`, `PLATFORM:ADMIN_TREASURY`, `PLATFORM:GAME_POOL`).
3. **Concurrency-Safe Sandbox Payouts & Refunds**:
   - Withdrawals atomically check `{ userId, ves: { $gte: amount } }` and deduct VEs on submission.
   - Partial unique `{ userId, idempotencyKey }` index + rollback compensation prevents parallel duplicate debits.
   - `SandboxPaymentProvider` validates beneficiaries and generates deterministic `SBX-*` simulated references (zero real money transferred).
   - Admin rejections atomically enforce `PENDING/PROCESSING -> REJECTED` once and issue a single `REFUND` credit reversal.
4. **Referral Tracking & Attribution (Zero Unapproved Payouts)**:
   - Every user has a unique `referralCode` (`VEL-...`); signups can optionally link `referredByUserId`.
   - Blocks self-referrals, duplicate attribution, and invalid codes while keeping automatic VEs payouts at `0` (`PENDING_BUSINESS_RULE`) until VELOOP approves reward rules.
5. **Interactive Admin Analytics & KPI Dashboard**:
   - UTC date range presets (`All Time`, `7D`, `30D`, `90D`, custom dates), currency filter, source filter, live search, referral conversion funnel table, user status moderation (`active`, `suspended`, `locked`), user conflict scanner, and CSV exports.

---

## 3. Setup Instructions

### Prerequisites
- Node.js v20+ and npm (`tsx` is included in production `dependencies` so `npm start` works even when `devDependencies` are omitted)

### Installation & Local Development
1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables using [`.env.example`](./.env.example) as reference (do **not** commit `.env` files):
   - `MONGODB_URI` (or `MONGODB_URL`; leave unset for local non-production `MongoMemoryServer` sandbox)
   - `JWT_SECRET` (required `>= 32` characters when `NODE_ENV=production`)
   - `APP_URL`, `CORS_ORIGIN`, `PORT`, `ALLOW_DEMO_LOGIN=false`, `VITE_ENABLE_DEMO_LOGIN=false`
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
   npm run test:p0
   npm run test:replset
   npm run test:e2e
   ```
5. Legacy Atlas Schema & Journal Migration Runbook (`/server/scripts/migrateLegacyAtlas.ts`):
   - **Workflow:** `1. Atlas Snapshot Backup` $\rightarrow$ `2. Mentor/Stakeholder Approval` $\rightarrow$ `3. Read-Only Dry-Run` $\rightarrow$ `4. Confirmed Apply` $\rightarrow$ `5. Post-Migration Verification` (`GET /api/health`, `GET /api/admin/user-conflicts`, `KPI-30 = 100%`, `KPI-31 = 0`). See [`Database_design.md`](./Database_design.md) §2.6 for rollback limitations.
   ```bash
   # Step 3: Read-only preflight dry-run (checks duplicates, missing fields, un-journaled txs)
   npm run migrate:atlas

   # Step 4: Explicit non-destructive apply (requires Atlas backup + both apply & confirm flags)
   npm run migrate:atlas -- --apply --confirm-atlas-migration
   ```
6. Type-check & production build:
   ```bash
   npm run lint
   npm run build
   ```

### Seeded Sandbox Accounts (Evaluation-Only Demo)
- **Demo User (`demo@veloop.test`)** (`role: 'user'`, Referral Code: `VEL-DEMO01`) and **Demo Admin (`admin@veloop.test`)** (`role: 'admin'`) are pre-seeded only in non-production sandboxes and preserved on the evaluation Atlas dataset.
- Production client builds (`npm run build`) use `/vite.config.ts` to force production dead-code elimination regardless of shell `NODE_ENV`, excluding 1-click quick-login buttons and containing **zero embedded demo credentials**. In local development only (`vite` dev middleware / `NODE_ENV !== 'production'`), the UI uses `POST /api/auth/demo-login` (disabled in `NODE_ENV=production`).

### Production Persistence & Render Deployment (MongoDB Atlas)
The hosted Render deployment connects to **MongoDB Atlas** with existing Atlas `SIMULATED_DEMO_DATA` records preserved and the `NODE_ENV=production` demo-seeding guard active. To deploy or maintain:
1. Provision a MongoDB Atlas cluster and database user with read/write privileges on `veloop_rewards`.
2. In **MongoDB Atlas -> Network Access**, allowlist Render's outbound static IPs (or establish Private Link / VPC peering).
3. In **Render -> Service -> Build & Start**:
   - Build Command: `npm install && npm run build` (`vite build` outputs `dist/`, while `tsx` stays in `dependencies` for production runtime)
   - Start Command: `npm start` (`tsx server.ts`)
   - Health Check Path: `/api/health`
4. In **Render -> Service -> Environment**, configure:
   - `NODE_ENV=production`
   - `MONGODB_URI=mongodb+srv://<db_user>:<db_password>@<cluster-host>/<db_name>?retryWrites=true&w=majority` (avoid leaving a duplicate stale `MONGODB_URL`; percent-encode special password characters)
   - `JWT_SECRET=<cryptographically-random-string-at-least-32-chars>`
   - `APP_URL=https://veloop-rewards-fpii.onrender.com` (plus `CORS_ORIGIN` if an external frontend domain is used)
   - `ALLOW_DEMO_LOGIN=false`
5. Verify `GET /api/health` returns `database.mode: "atlas"`, `database.connected: true`, `database.persistent: true`, and `database.pingOk: true`. Real payment integrations and actual VELOOP production data feeds remain **NOT IMPLEMENTED / NOT CONNECTED**.

---

## 4. Deliverables Index

| Deliverable | Description |
| :--- | :--- |
| `REVIEW_FEEDBACK_IMPLEMENTATION_REPORT.md` | **Review Feedback Implementation Report** (77% review traceability, completion & block status) |
| `BUSINESS_RULES_PENDING_APPROVAL.md` | Open business rules awaiting company approval (FX rates, referrals, SLA, UTC/IST, 12 KPIs) |
| `PAYMENT_GATEWAY_INTEGRATION_STATUS.md` | `SandboxPaymentProvider`, fail-closed external adapters & HMAC webhook verification status |
| `VELOOP_ACTIVITY_DATA_INTEGRATION_STATUS.md` | S2S `AdRevenue`/`SessionLogs`/`TaskEvents`/`FeatureEvents` ingestion & feed boundary status |
| `ADMIN_DASHBOARD_VERIFICATION_REPORT.md` | Admin RBAC, API audit, analytics/CSV safety, mobile UI fixes & `BLOCKED_PENDING_AUTHORIZED_ADMIN` |
| `END_TO_END_TEST_EVIDENCE.md` | Real executed outputs for all 7 suites (`66 PASS / 0 FAIL / 1 NOT_TESTABLE`) & `TC-23` note |
| `ENV_INTEGRATION_CONFIGURATION_AUDIT.md` | Audit of all 14 payment gateway/telemetry env vars & `VELOOP_PRODUCTION` gate (`E2E-05`) |
| `SECURITY_VERIFICATION_REPORT.md` | Security controls, `500` error masking, `dist/` bundle scan & `bun audit` findings |
| `DATABASE_PERSISTENCE_VERIFICATION.md` | Live Atlas health check (`2026-12-03`), replica-set tx proof & safe restart verification |
| `FINAL_MENTOR_DEMONSTRATION_CHECKLIST.md` | Live demo checklist, mobile UI checks & mentor sign-off boundary guide |
| `FINAL_INTERNSHIP_SUBMISSION_REPORT.md` | Prior consolidated internship submission report |
| `FINAL_PROJECT_AUDIT.md` | Complete technical, security, KPI (`46`), and mentor-classification audit report |
| `FINAL_TEST_AND_SECURITY_EVIDENCE.md` | Final consolidated test suite (`61 PASS / 0 FAIL / 1 NOT_TESTABLE`), security & logout/re-login persistence summary |
| `FINAL_KPI_VALIDATION_REPORT.md` | Final summary of all 46 KPIs (`28 Validated / 12 Needs Business Confirmation / 6 Not Testable`) |
| `FINAL_DATABASE_AND_ER_DESIGN.md` | Final MongoDB Atlas/Mongoose schema, 9-collection ER matrix & legacy migration summary |
| `FINAL_PRODUCTION_ROADMAP.md` | Final phased roadmap from `SIMULATED DEMO` sandbox to live commercial VELOOP integration |
| `FINAL_PENDING_APPROVALS.md` | Consolidated company approvals (`NEEDS BUSINESS CONFIRMATION`) & **`WAITING FOR AUTHORIZED MENTOR ACCOUNT`** list |
| `FINAL_MENTOR_DEMONSTRATION_GUIDE.md` | Concise 5-minute mentor walkthrough, mobile responsive manual checklist & non-destructive Atlas restart procedure |
| `FINAL_PROJECT_README.md` | Final submission navigation hub linking code modules, APIs, test commands & deliverables |
| `README.md` | Project overview, setup instructions, architecture, migration runbook, and deliverables index |
| `FINAL_PRE_SUBMISSION_REPORT.md` | Master pre-submission verification report (timestamped test logs, data separation & statuses) |
| `FINAL_PENDING_TASKS_REPORT.md` | Remaining pending/blocked items grouped by mentor credentials, business confirmation & integrations |
| `MENTOR_DEMONSTRATION_CHECKLIST.md` | Live 5-minute walkthrough, manual browser E2E/mobile checklist & non-destructive persistence steps |
| `Wallet_Withdrawal_Security.md` | Security audit of wallet/journal integrity, withdrawal state transitions, and hardening controls |
| `TEST_EVIDENCE_REPORT.md` | Genuine automated test execution evidence (`61 PASS, 0 FAIL, 1 NOT_TESTABLE`), health probe & practical transcript |
| `Test_Execution_Report.md` | Historical `2026-11-19` `npm test` snapshot preserved with superseding status notice |
| `Test_cases.md` | 23-case core test specification (`TC-01`–`TC-23`) |
| `Database_design.md` | MongoDB schemas (`9` collections), indexes, seeding guard, migration script, and conflict strategy |
| `ER_Relationship_Validation.md` | Entity-Relationship audit (`9` collections), PK/FK checks, and remaining roadmap items |
| `KPI_Validation_Report.md` | Validation audit of all 46 KPIs (`28 Validated`, `12 Needs Business Confirmation`, `6 Not Testable`) |
| `Analytics_Specification.md` | Wallet, Rewards, Withdrawal (`KPI-40`), and Referral analytics separating `SIMULATED_DEMO_DATA` vs missing production data |
| `Production_Integration_Roadmap.md` | Phased roadmap from current `SIMULATED_DEMO_DATA` sandbox to live VELOOP production integration |
