# VELOOP Rewards — Test Evidence Report

**Prepared For:** Technical & Milestone Verification  
**Latest Verification Date (UTC):** `2026-11-26` (`12:14 UTC`)  
**Runtime Environment:** Node.js `v22.23.2` · npm `10.9.8` · Linux Sandbox Container (`MongoMemoryServer ^11.3.0`, `MongoMemoryReplSet`, `Mongoose ^9.12.1`, `Express ^4.21.2`)  
**Data Classification:** `SIMULATED_DEMO_DATA` (Local container tests execute in isolated `MongoMemoryServer` / `MongoMemoryReplSet` databases under `unset MONGODB_URI MONGODB_URL MONGO_URL` with `productionDataConnected: false`; external Render deployment was previously verified connected to MongoDB Atlas with `connected=true`, `persistent=true`, preserving `SIMULATED_DEMO_DATA` records; real payment integrations and actual VELOOP production data remain **NOT IMPLEMENTED / NOT CONNECTED**)  
**Scope:** Automated execution across core integration, withdrawal state-machine & rollback security (`WS-01`–`WS-07`), schema-backed KPI accuracy (`KPI-TEST-01`–`KPI-TEST-07` incl. `KPI-40`), platform hardening (`PH-01`–`PH-09`), Phase P0 double-entry accounting/auth/CSV/migration checks (`P0-01`–`P0-12`), replica-set multi-document ACID transactions (`RS-01`–`RS-04`), production client bundle secret scan (enforced cross-platform in `/vite.config.ts`), `bun audit`, `tsc --noEmit`, `vite build`, and live dev-mode Vite middleware `/api/health` smoke check.

---

## 1. Executive Summary

| Verification Command | Purpose | Result | Details |
| :--- | :--- | :--- | :--- |
| `npm test` (`tsx test/runTests.ts`) | Primary 23-case core suite | **22 PASS · 0 FAIL · 1 NOT_TESTABLE** | `TC-01`–`TC-22` PASS (including `TC-19` Referral Conversion KPI); `TC-23` External Atlas DB remains **NOT_TESTABLE** inside isolated local/container test environment |
| `npm run test:security` (`tsx test/withdrawalSecurityTests.ts`) | Withdrawal state-machine, concurrency & rollback suite | **7 PASS · 0 FAIL** | Covers `WS-01`–`WS-07` (`WS-07`: standalone rollback & reversal when `AuditLog` persistence fails) |
| `npm run test:kpi` (`tsx test/kpiAnalyticsTests.ts`) | Schema-backed KPI & analytics accuracy suite | **7 PASS · 0 FAIL** | Covers `KPI-TEST-01`–`KPI-TEST-07` (including `duplicateIdempotencyBlockedCount` and `KPI-40` APPROVED multi-currency payout valuation) |
| `npm run test:hardening` (`tsx test/platformHardeningTests.ts`) | Referral attribution, payout sandbox, DB health, seed guard & security suite | **9 PASS · 0 FAIL** | Covers `PH-01`–`PH-09` (`PH-08`: `MONGODB_URI` precedence & production `503` failure reporting; `PH-09`: `NODE_ENV=production` blocks demo seeding while preserving dev/test seeding) |
| `npm run test:p0` (`tsx test/p0ReliabilitySecurityTests.ts`) | Phase P0 double-entry ledger, security, CSV & migration suite | **12 PASS · 0 FAIL** | Covers `P0-01`–`P0-12` (2-leg balanced `JournalEntry`, atomic wallet upsert, daily/spin concurrency, bundle isolation `P0-06`, `tokenVersion` revocation `P0-07`, rate limits, CSV injection neutralization `P0-11`, non-destructive legacy migration `P0-12`) |
| `npm run test:replset` (`tsx test/replicaSetTransactionTests.ts`) | Isolated replica-set multi-document ACID suite | **4 PASS · 0 FAIL** | Covers `RS-01`–`RS-04` using `MongoMemoryReplSet` verifying real transaction commit & abort rollback parity across `Wallet`, `WalletTransaction`, `JournalEntry`, `Withdrawal`, and `AuditLog` |
| `bun audit` (`v1.4.4`) | Lockfile dependency vulnerability check | **PASS (0 vulnerabilities)** | Checked `324 packages` cleanly (`140.00ms` on `2026-11-26`) |
| `npm run lint` (`tsc --noEmit`) | Strict TypeScript static type check | **PASS (0 errors)** | Clean compilation across backend, scripts, tests, and React frontend |
| `npm run build` (`vite build`) | Production client bundle & credential scan | **PASS** | Built `dist/index.html` (`0.95 kB`), `dist/assets/index-YHP4mXqB.css` (`54.35 kB`), `dist/assets/index-CcnV1Hk_.js` (`406.68 kB`); `/vite.config.ts` strips dev demo flags during production builds even if `NODE_ENV=development` is set (`0` matches for demo credentials, `/auth/demo-login`, `1-Click Demo Login`, or `evaluation-only sandbox`) |
| Ephemeral Dev Server Smoke Check | `PORT=3199 NODE_ENV=development npx tsx server.ts` | **PASS (`HTTP 200`)** | `/api/health` returned `status: "healthy"`, `mode: "embedded"`, `connected: true`, `pingOk: true` (`4ms` latency); Vite middleware served `/src/main.tsx` and kept dev `/auth/demo-login` active |
| Render + MongoDB Atlas Deployment | External hosted runtime (verified prior to local Vite hardening) | **Verified Healthy (External)** | External deployment connected to Atlas (`connected=true`, `persistent=true`) with existing demo data preserved; latest local build guard should be pushed/deployed on next approved release |
| Browser / UI E2E Tests | Headless browser DOM & visual click tests | **NOT TESTABLE** | No Chromium/Chrome binary or Playwright/Puppeteer runner is installed in this sandbox container; React UI verified via source inspection, `tsc --noEmit`, `vite build`, and live Express/Vite smoke checks |

**Aggregate Automated Assertions:** **`61 PASS`** (`22 + 7 + 7 + 9 + 12 + 4`), **`0 FAIL`**, **`1 NOT_TESTABLE`** (`TC-23` in local/container runner), plus Browser E2E **`NOT TESTABLE`** in this container.

---

## 2. Core Integration Suite (`npm test` — `test/runTests.ts`, `22 PASS · 0 FAIL · 1 NOT_TESTABLE`)

Every passing case below executes against an in-process Express server bound to `127.0.0.1` (`createApp()`) backed by isolated embedded `MongoMemoryServer` collections (`veloop_rewards`). Historical per-case reference durations from `test/runTests.ts` are shown alongside the fresh `2026-11-26` full-suite re-execution (`22 PASS · 0 FAIL · 1 NOT_TESTABLE`).

| Test ID | Category | Test Case Description | Verified Result | Historical Duration |
| :--- | :--- | :--- | :--- | :---: |
| **TC-01** | Authentication | Register new user via `POST /api/auth/register` and initialize 5-currency wallet | `HTTP 201; wallet=(1000 VEs, 0 SVEs, 10 Gems, 50 Tokens, 2 Spins)` + balanced 2-leg `JournalEntry` rows | `147ms` |
| **TC-02** | Authentication | Reject duplicate email registration via `POST /api/auth/register` | `HTTP 409: An account with this email already exists` | `5ms` |
| **TC-03** | Authentication | Authenticate seeded admin and reject invalid password on `POST /api/auth/login` | `Bad password -> HTTP 401; Admin login -> HTTP 200 (role=admin)` | `198ms` |
| **TC-04** | Authentication | Block suspended user login and authenticated endpoints | `HTTP 403 returned for suspended user` | `178ms` |
| **TC-05** | Authentication & RBAC | Enforce JWT authentication and prevent regular user from accessing `/api/admin/users` | `Unauth -> 401; Invalid JWT -> 401; Non-admin on /admin/users -> 403` | `15ms` |
| **TC-06** | User Records | Normalize email casing on creation and audit conflicting user records via `GET /api/admin/user-conflicts` | `Email normalized; conflict scan -> 0 duplicates` | `9ms` |
| **TC-07** | Wallet Balances | Verify multi-currency isolation across `ves`, `sves`, `gems`, `tokens`, `spins` | `Gems=45 while VEs=100, SVEs=200, Tokens=40, Spins=5` | `11ms` |
| **TC-08** | Wallet Balances | Reject negative or zero credit/debit amounts in `WalletService` | `Negative credit rejected; Zero debit rejected; balance preserved` | `2ms` |
| **TC-09** | Rewards | Claim daily reward via `POST /api/wallet/claim-daily` | `HTTP 200; wallet credited +250 VEs and +1 Spin` | `16ms` |
| **TC-10** | Rewards | Enforce 24h cooldown on second `POST /api/wallet/claim-daily` attempt | `HTTP 400 cooldown active` | `8ms` |
| **TC-11** | Rewards | Spin Fortune Wheel via `POST /api/wallet/spin` | `Spins decremented by 1; won prize VEs credited atomically` | `16ms` |
| **TC-12** | Transactions | Verify double-entry `balanceBefore` and `balanceAfter` math across transactions | `Verified ledger rows for exact before/after arithmetic` | `2ms` |
| **TC-13** | Transactions | Filter & paginate ledger via `GET /api/wallet/transactions` | `Returned filtered VEs CREDIT records accurately` | `9ms` |
| **TC-14** | Withdrawals | Reserve VEs atomically on withdrawal and reject insufficient balance | `Reserved VEs on valid request; rejected insufficient funds cleanly` | `18ms` |
| **TC-15** | Withdrawals | Prevent duplicate deductions when identical `idempotencyKey` is submitted within 60s | `Both requests returned same withdrawalId; wallet debited once` | `12ms` |
| **TC-16** | Withdrawals & Admin | Approve pending withdrawal via `PATCH /api/admin/withdrawals/:id/approve` | `Status -> APPROVED with reviewNote` | `26ms` |
| **TC-17** | Withdrawals & Admin | Reject withdrawal via `PATCH /api/admin/withdrawals/:id/reject` and verify automatic VEs refund | `Status -> REJECTED; refunded VEs with REFUND ledger entry` | `23ms` |
| **TC-18** | Referrals | Credit `REFERRAL` source reward and verify referral metrics in `GET /api/admin/analytics` | `Referral VEs awarded and aggregated in analytics` | `40ms` |
| **TC-19** | Referrals | Calculate Referral Invite-to-Signup Conversion Rate KPI | `Invite + signup tracked; converted=1/2 (50%, rewardRuleStatus=PENDING_BUSINESS_RULE)` | `140ms` |
| **TC-20** | KPIs & Analytics | Verify `GET /api/admin/analytics` aggregations, date filtering, and simulated `dataOrigin` labeling | `HTTP 200; classification=SIMULATED_DEMO_DATA` | `14ms` |
| **TC-21** | Database & ER | Validate ER referential integrity across `Users`, `Wallets`, `Transactions`, `Withdrawals`, and `PayoutOptions` | `User(1)->Wallet(1), User(1)->Tx(N), User(1)->Withdrawal(N), Withdrawal->PayoutOption resolved` | `6ms` |
| **TC-22** | Database & ER | Verify admin manual credit creates `AuditLog` entry via `POST /api/admin/wallet/credit` | `Credited +25 tokens; AuditLog recorded` | `15ms` |

*(Note: `TC-23` intentionally returns `NOT_TESTABLE` inside the sandbox container when external `MONGODB_URI` / `MONGODB_URL` is absent or blocked by Atlas IP allowlisting.)*

---

## 3. Supplementary Verification Suites (`39 PASS · 0 FAIL` on `2026-11-26`)

### 3.1 Withdrawal State-Machine, Concurrency & Rollback Suite (`npm run test:security` — `7 PASS · 0 FAIL`)
- `✓ [WS-01]` Prevent rejection/refund and re-approval after a withdrawal is `APPROVED` $\rightarrow$ **PASS**
- `✓ [WS-02]` Prevent repeated rejection (double refund) and subsequent approval after `REJECTED` $\rightarrow$ **PASS**
- `✓ [WS-03]` Block approval and rejection/refund on `CANCELLED` withdrawal $\rightarrow$ **PASS**
- `✓ [WS-04]` Serialize concurrent approve and reject requests cleanly across multiple race trials $\rightarrow$ **PASS**
- `✓ [WS-05]` Prevent double refund under concurrent identical rejection requests across multiple trials $\rightarrow$ **PASS**
- `✓ [WS-06]` Serialize concurrent double-approval and allow transition from `PROCESSING` status $\rightarrow$ **PASS**
- `✓ [WS-07]` Roll back standalone `approve` / `reject` status (`PENDING` or `PROCESSING`) and reverse standalone `REFUND` wallet balance/transaction/journal entries if `AuditLog.create` fails $\rightarrow$ **PASS**

### 3.2 Schema-Backed KPI & Analytics Suite (`npm run test:kpi` — `7 PASS · 0 FAIL`)
- `✓ [KPI-TEST-01]` Verify exact values for KPIs 18, 19, 25, 28, 30, 31, 33 and separated VEs/all-currency counts on seeded demo data (plus `duplicateIdempotencyBlockedCount === 0`) $\rightarrow$ **PASS**
- `✓ [KPI-TEST-02]` Enforce mixed-currency isolation, `COMPLETED` status filter, `ADMIN_CREDIT` share, and `REFUND` non-reward/non-payout rules $\rightarrow$ **PASS**
- `✓ [KPI-TEST-03]` Verify zero-balance user excluded from KPI-18 and missing-wallet user captured in KPI-19 and KPI-31 $\rightarrow$ **PASS**
- `✓ [KPI-TEST-04]` Detect corrupted `balanceAfter` math in KPI-30 and unlogged wallet balance drift in KPI-31 $\rightarrow$ **PASS**
- `✓ [KPI-TEST-05]` Enforce symmetrical UTC `00:00:00.000Z` to `23:59:59.999Z` boundaries for `startDate` and `endDate` $\rightarrow$ **PASS**
- `✓ [KPI-TEST-06]` Return safe zero values without `NaN` or `Infinity` on empty collections (HTTP + `AnalyticsService`) $\rightarrow$ **PASS**
- `✓ [KPI-TEST-07]` Compute `KPI-40` total payout value by currency (`INR`, `USD`, `EUR`) exclusively across `APPROVED` withdrawals with fallback `PayoutOption.currency` lookup $\rightarrow$ **PASS**

### 3.3 Referral, Payout Sandbox, DB, Seed Guard & Security Hardening Suite (`npm run test:hardening` — `9 PASS · 0 FAIL`)
- `✓ [PH-01]` Assign unique `referralCode` at registration, validate publicly, and track referral invites $\rightarrow$ **PASS**
- `✓ [PH-02]` Block self-referral invites, self-referral attribution, and invalid referral codes $\rightarrow$ **PASS**
- `✓ [PH-03]` Attribute referred signup with `rewardRuleStatus=PENDING_BUSINESS_RULE` (`0` auto VEs), prevent duplicates, and expose via admin API $\rightarrow$ **PASS**
- `✓ [PH-04]` Snapshot `Withdrawal.payoutCurrency`, record `SandboxPaymentProvider` reference on approve, serialize concurrent duplicate `idempotencyKey`, and track `KPI-34` (`duplicateIdempotencyBlockedCount`) $\rightarrow$ **PASS**
- `✓ [PH-05]` Enforce mass-assignment blocking, currency allowlist, finite bounds, pagination clamping, ReDoS escape, and security headers $\rightarrow$ **PASS**
- `✓ [PH-06]` Report live DB ping, persistent/sandbox classification in `/api/health`, and mask URI secrets safely $\rightarrow$ **PASS**
- `✓ [PH-07]` Block NoSQL operator objects across auth/query/admin routes, handle missing resources, and enforce non-wildcard CORS $\rightarrow$ **PASS**
- `✓ [PH-08]` Prioritize `MONGODB_URI` over `MONGODB_URL`, preserve special characters unchanged, mask unencoded `@` passwords, and report `503` Atlas failure in production without embedded fallback $\rightarrow$ **PASS**
- `✓ [PH-09]` Block automatic demo seeding in `NODE_ENV=production` (`0` rows created across collections via `seedInitialData` & `seedIfAllowed`) and preserve development/test seeding behavior $\rightarrow$ **PASS**

### 3.4 Phase P0 Reliability, Double-Entry Ledger, Auth & CSV Security Suite (`npm run test:p0` — `12 PASS · 0 FAIL`)
- `✓ [P0-01]` Enforce balanced per-currency `DEBIT`/`CREDIT` journal legs across seeded ledgers and reject unbalanced postings $\rightarrow$ **PASS**
- `✓ [P0-02]` Enforce 8+ char password policy and record starter signup balances with balanced double-entry ledger/journals and zero KPI-31 drift $\rightarrow$ **PASS**
- `✓ [P0-03]` Serialize concurrent `WalletService.getWallet` upserts, block parallel `claim-daily` races, and refund Fortune Wheel spins on mid-flight credit error $\rightarrow$ **PASS**
- `✓ [P0-04]` Return `0` `totalEarnedVes` when credit ledger is empty and include `PROCESSING` withdrawals in `/api/wallet/summary` $\rightarrow$ **PASS**
- `✓ [P0-05]` Verify `runInTransaction` and roll back speculative withdrawal debits on non-duplicate DB failure $\rightarrow$ **PASS**
- `✓ [P0-06]` Verify zero hardcoded demo passwords in client source, exclude `/auth/demo-login` and `1-Click Demo Login` from production `dist/assets/*.js` bundles (enforced in `/vite.config.ts` even under shell `NODE_ENV=development`), and block `/api/auth/demo-login` in `NODE_ENV=production` & `ALLOW_DEMO_LOGIN=false` $\rightarrow$ **PASS**
- `✓ [P0-07]` Enforce JWT `tokenVersion` revocation on logout/change-password/status-lock, failed-login temporary lockout (`423`), and `PATCH /api/admin/users/:id/status` $\rightarrow$ **PASS**
- `✓ [P0-08]` Enforce rate limiting on `/api/referrals/validate/:code` and verify `tsx` resides in runtime `dependencies` $\rightarrow$ **PASS**
- `✓ [P0-09]` Serialize concurrent duplicate `idempotencyKey` withdrawals in standalone mode with `1` withdrawal, `1` debit, and `1` journal group $\rightarrow$ **PASS**
- `✓ [P0-10]` Roll back wallet balance, transactions, and journals on `JournalEntry` and `AuditLog` failures in user/admin credit & debit routes $\rightarrow$ **PASS**
- `✓ [P0-11]` Neutralize CSV formula-injection payloads (`=`, `+`, `-`, `@`, `\t`, `\r`) while preserving finite negative numbers and verify admin all-status payout options & filtered audit logs $\rightarrow$ **PASS**
- `✓ [P0-12]` Run non-destructive legacy Atlas migration (`dry-run` default, explicit `--apply` confirmation guard, duplicate halt, untouched balances/passwords, and balanced 2-leg `JournalEntry` backfill parity) $\rightarrow$ **PASS**

### 3.5 Replica-Set Multi-Document ACID Transaction Suite (`npm run test:replset` — `4 PASS · 0 FAIL`)
- `✓ [RS-01]` Commit concurrent `Withdrawal` + `Wallet` + `WalletTransaction` + `JournalEntry` atomically inside `MongoMemoryReplSet` session without duplicate debits $\rightarrow$ **PASS**
- `✓ [RS-02]` Abort multi-document `approveWithdrawal` session cleanly on injected error without partial `Withdrawal` status or `AuditLog` writes $\rightarrow$ **PASS**
- `✓ [RS-03]` Abort multi-document `rejectWithdrawal` session cleanly on injected error without partial `REFUND` wallet balance or ledger writes $\rightarrow$ **PASS**
- `✓ [RS-04]` Abort admin wallet manual credit/debit transaction cleanly when `AuditLog.create` fails (`0` partial wallet/journal mutations) $\rightarrow$ **PASS**

---

## 4. Detailed Analysis of `NOT_TESTABLE` Items (`TC-23` & Browser E2E)

### 4.1 `TC-23` — Verify Live Connection to External VELOOP Production MongoDB Atlas Cluster
- **Status inside Local/Container Test Environment:** `NOT_TESTABLE` (`0ms`)
- **Observed Container Output:** `NOT TESTABLE: Running in embedded mode (External MONGODB_URL/MONGODB_URI not configured or IP not whitelisted in sandbox container).`
- **Why It Cannot Be Tested Inside the Local/Container Runner:**
  1. Ephemeral AI Studio/sandbox containers use dynamic outbound IPs that are not allowlisted on MongoDB Atlas Network Access (`IP_ALLOWLIST_OR_TIMEOUT`), so tests run cleanly under `unset MONGODB_URI MONGODB_URL MONGO_URL` against isolated `MongoMemoryServer` and `MongoMemoryReplSet` instances.
- **External Hosted Deployment Status:**
  - Outside the container, the previously deployed Render runtime verified healthy MongoDB Atlas connectivity (`connected=true`, `persistent=true`) with the `NODE_ENV=production` demo-seeding guard active and existing `SIMULATED_DEMO_DATA` preserved. Current local code hardening changes are ready for controlled staging deployment + `npm run migrate:atlas` dry-run/apply once approved.
  - **Important Simulation Notice:** All wallet rewards, payouts, withdrawals, and analytics remain **`SIMULATED_DEMO_DATA`**. Real payment integrations (`RazorpayX`/`Cashfree`/`PayPal`) and actual VELOOP production data feeds remain **NOT IMPLEMENTED / NOT CONNECTED**.

### 4.2 Browser / UI E2E Execution
- **Status:** `NOT TESTABLE` in this container.
- **Why:** No headless Chromium binary, Playwright, or Cypress runner is installed in this sandbox container.
- **Verification Completed Instead:** `tsc --noEmit` across all `/src` TSX files (`0` errors), `npm run build` (`vite build`), production bundle scan (`0` leaked demo credentials), grep check confirming `0` `alert(` calls in `/src`, and live Express `PORT=3199` `/api/health` smoke check (`HTTP 200`).

---

## 5. Build, Audit, Bundle-Scan & Health Smoke Outputs (`2026-11-26`)

```text
> bun audit
bun audit v1.4.4 (38afee6c8)
No vulnerabilities found (checked 324 packages) [140.00ms]

> npm run lint
> tsc --noEmit
(exit code 0 — 0 errors)

> npm run build (under NODE_ENV=development shell, normalized by /vite.config.ts)
> vite build
dist/index.html                   0.95 kB │ gzip:   0.42 kB
dist/assets/index-YHP4mXqB.css   54.35 kB │ gzip:   9.70 kB
dist/assets/index-CcnV1Hk_.js   406.68 kB │ gzip: 105.97 kB

> Production JS bundle scan (dist/assets/index-CcnV1Hk_.js)
AdminSecure123!: 0 | Password123!: 0 | admin@veloop.test: 0 | demo@veloop.test: 0 | /auth/demo-login: 0 | 1-Click Demo Login: 0 | evaluation-only sandbox: 0

> Dev middleware smoke check (PORT=3199 NODE_ENV=development npx tsx server.ts)
GET /api/health -> HTTP 200 {"status":"healthy","app":"VELoop Rewards - Wallet & Payout System","environment":"development","database":{"mode":"embedded","connected":true,"persistent":false,"pingOk":true,"latencyMs":4,"readyState":1}}
GET / -> served /src/main.tsx
GET /src/services/api.ts -> served devSandboxAuth (/auth/demo-login active in dev mode)
```

