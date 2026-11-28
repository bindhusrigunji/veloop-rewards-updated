# VELOOP Rewards — Test Evidence Report

**Prepared For:** Technical, Security & Final Internship Verification  
**GitHub Repository:** `https://github.com/bindhusrigunji/veloop-rewards-updated` (`main`, remote HEAD `3a83926`)  
**Live Render Deployment:** `https://veloop-rewards-fpii.onrender.com/` (`GET /api/health` verified `2026-11-28T14:25:50Z`: `HTTP 200 healthy`, MongoDB Atlas `connected: true`, `persistent: true`, `supportsTransactions: true`, `pingOk: true`, `latencyMs: 233`)  
**Latest Verification Date (UTC):** `2026-11-28` (`14:24 UTC` – `14:26 UTC`)  
**Runtime Environment:** Node.js `v22.23.5` · npm `10.9.9` · bun `1.4.4` · Linux Sandbox Container (`MongoMemoryServer ^11.3.0`, `MongoMemoryReplSet`, `Mongoose ^9.12.1`, `Express ^4.21.2`)  
**Data Classification:** `SIMULATED DEMO` (`SIMULATED_DEMO_DATA`, `productionDataConnected: false`; local container suites run against isolated `MongoMemoryServer` / `MongoMemoryReplSet` instances under `unset MONGODB_URI MONGODB_URL MONGO_URL`; real payment gateways & production telemetry feeds remain **`NOT IMPLEMENTED`**)  
**Scope:** Automated execution across core integration, withdrawal state-machine & rollback security (`WS-01`–`WS-07`), schema-backed KPI accuracy (`KPI-TEST-01`–`KPI-TEST-07` incl. `KPI-40`), platform hardening (`PH-01`–`PH-09`), Phase P0 double-entry accounting/auth/CSV/UI error-handling/URL-encoding/migration checks (`P0-01`–`P0-12`), replica-set multi-document ACID transactions (`RS-01`–`RS-04`), same-account logout/re-login persistence check, production client bundle secret scan (`/vite.config.ts`), `bun audit`, `tsc --noEmit`, `vite build`, and live Render `/api/health`.

---

## 1. Executive Summary

| Verification Command | Purpose | Result | Details |
| :--- | :--- | :--- | :--- |
| `npm test` (`tsx test/runTests.ts`) | Primary 23-case core suite | **22 PASS · 0 FAIL · 1 NOT_TESTABLE** | `TC-01`–`TC-22` PASS (including `TC-19` Referral Conversion KPI); `TC-23` External Atlas DB remains **`NOT_TESTABLE`** inside isolated local/container test environment |
| `npm run test:security` (`tsx test/withdrawalSecurityTests.ts`) | Withdrawal state-machine, concurrency & rollback suite | **7 PASS · 0 FAIL** | Covers `WS-01`–`WS-07` (`WS-07`: standalone rollback & reversal when `AuditLog` persistence fails) |
| `npm run test:kpi` (`tsx test/kpiAnalyticsTests.ts`) | Schema-backed KPI & analytics accuracy suite | **7 PASS · 0 FAIL** | Covers `KPI-TEST-01`–`KPI-TEST-07` (including `duplicateIdempotencyBlockedCount` and `KPI-40` APPROVED multi-currency payout valuation) |
| `npm run test:hardening` (`tsx test/platformHardeningTests.ts`) | Referral attribution, payout sandbox, DB health, seed guard & security suite | **9 PASS · 0 FAIL** | Covers `PH-01`–`PH-09` (`PH-08`: `MONGODB_URI` precedence & production `503` failure reporting; `PH-09`: `NODE_ENV=production` blocks demo seeding while preserving dev/test seeding) |
| `npm run test:p0` (`tsx test/p0ReliabilitySecurityTests.ts`) | Phase P0 double-entry ledger, security, CSV, UI/URL guards & migration suite | **12 PASS · 0 FAIL** | Covers `P0-01`–`P0-12` (2-leg balanced `JournalEntry`, atomic wallet upsert, daily/spin concurrency, bundle isolation `P0-06`, `tokenVersion` revocation `P0-07`, rate limits, CSV injection neutralization, `encodeURIComponent` & inline UI error/retry states `P0-11`, non-destructive legacy migration `P0-12`) |
| `npm run test:replset` (`tsx test/replicaSetTransactionTests.ts`) | Isolated replica-set multi-document ACID suite | **4 PASS · 0 FAIL** | Covers `RS-01`–`RS-04` using `MongoMemoryReplSet` verifying real transaction commit & abort rollback parity across `Wallet`, `WalletTransaction`, `JournalEntry`, `Withdrawal`, and `AuditLog` |
| `bun audit` (`v1.4.4`) | Lockfile dependency vulnerability check (`14:25:50Z`) | **PASS (0 vulnerabilities)** | Checked `324 packages` cleanly (`154.00ms`, `exit 0`) |
| `npm run lint` (`tsc --noEmit`) | Strict TypeScript static type check (`14:25:50Z`–`14:26:07Z`) | **PASS (0 errors)** | Clean compilation (`exit 0`) across backend, scripts, tests, and React frontend |
| `npm run build` (`vite build`) | Production client bundle & credential scan (`14:26:07Z`–`14:26:09Z`) | **PASS** | Built `dist/index.html` (`0.95 kB`), `dist/assets/index-CP84kNc9.css` (`54.38 kB`), `dist/assets/index-By6dFDpq.js` (`411.00 kB`, `946ms`, `exit 0`); `0` demo secrets in bundle |
| Live Render `/api/health` | Hosted production health probe (`14:25:50Z`) | **PASS (`HTTP 200 healthy`)** | `mode: "atlas"`, `connected: true`, `persistent: true`, `supportsTransactions: true`, `pingOk: true`, `latencyMs: 233`, `duplicateEnvVarsDetected: false` |
| Isolated Practical & Persistence Runs | Same-account re-login (`14:24:31Z`) + full workflow (`13:35:21Z`) | **PASS (`HTTP 200`/`201`/`401`/`403`)** | Verified credit/debit/claim/spin/10-of-10 journal balance, duplicate withdrawal dedup, `SandboxPaymentProvider` approve & reject+refund, RBAC `401`/`403`, and byte-identical balances/transactions after logout & re-login |
| Mobile Responsive & Post-Restart Parity | Tailwind `375px` drawer UI & Render restart check | **`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION`** | Responsive drawer/grids verified in `/src/components/Navbar.tsx`; manual browser click test (`375px`) & post-push Render restart parity run require Chrome + Render dashboard access |
| Manual Admin UI Verification | Admin Dashboard, Users & Wallets, Audit Trail, Analytics | **`WAITING FOR AUTHORIZED MENTOR ACCOUNT`** | Audited in source and verified at backend API level; live manual browser verification blocked because no mentor-authorized admin account was supplied and creating/promoting admin accounts is prohibited |
| Browser / UI E2E Tests | Headless browser DOM & visual click tests | **`NOT TESTABLE`** | No Chromium/Chrome binary or Playwright/Cypress runner is installed in this sandbox container |

**Aggregate Automated Assertions:** **`61 PASS`** (`22 + 7 + 7 + 9 + 12 + 4`), **`0 FAIL`**, **`1 NOT_TESTABLE`** (`TC-23` in local/container runner), plus Browser E2E **`NOT TESTABLE`** in this container.

---

## 2. Core Integration Suite (`npm test` — `test/runTests.ts`, `22 PASS · 0 FAIL · 1 NOT_TESTABLE`)

Every passing case below executes against an in-process Express server bound to `127.0.0.1` (`createApp()`) backed by isolated embedded `MongoMemoryServer` collections (`veloop_rewards`). Representative per-case metrics from `test/runTests.ts` are shown alongside the fresh `2026-11-28` full-suite re-execution (`22 PASS · 0 FAIL · 1 NOT_TESTABLE`).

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

## 3. Supplementary Verification Suites (`39 PASS · 0 FAIL` on `2026-11-28`)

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

## 5. Timestamped Command Execution Log & Bundle Scan (`2026-11-28 UTC`)

| Command | Start / Recorded (UTC) | End (UTC) | Exit Code | Observed Output Summary |
| :--- | :---: | :---: | :---: | :--- |
| `npm run test:kpi` | `14:24:22Z` | `14:24:22Z` | `0` | `TOTAL: 7 \| PASS: 7 \| FAIL: 0` (`KPI-TEST-01`–`KPI-TEST-07`) |
| `npm run test:hardening` | `14:24:22Z` | `14:24:33Z` | `0` | `TOTAL: 9 \| PASS: 9 \| FAIL: 0` (`PH-01`–`PH-09`) |
| `npm run test:p0` | `14:24:33Z` | `14:24:39Z` | `0` | `TOTAL: 12 \| PASS: 12 \| FAIL: 0` (`P0-01`–`P0-12`) |
| `npm run test:replset` | `14:24:39Z` | `14:24:43Z` | `0` | `TOTAL: 4 \| PASS: 4 \| FAIL: 0` (`RS-01`–`RS-04`) |
| `npm test` | `14:25:30Z` | `14:25:31Z` | `0` | `22 PASS \| 0 FAIL \| 1 NOT_TESTABLE` (`TC-01`–`TC-22` PASS; `TC-23` `NOT_TESTABLE`) |
| `npm run test:security` | `14:25:31Z` | `14:25:34Z` | `0` | `TOTAL: 7 \| PASS: 7 \| FAIL: 0` (`WS-01`–`WS-07`) |
| `npm run lint` (`tsc --noEmit`) | `14:25:50Z` | `14:26:07Z` | `0` | `0` TypeScript errors |
| `npm run build` (`vite build`) | `14:26:07Z` | `14:26:09Z` | `0` | `dist/index.html` (`0.95 kB`), `dist/assets/index-CP84kNc9.css` (`54.38 kB`), `dist/assets/index-By6dFDpq.js` (`411.00 kB`, `946ms`) |
| `bun audit` | `14:25:50Z` | `14:25:50Z` | `0` | `No vulnerabilities found (checked 324 packages) [154.00ms]` |
| `curl https://veloop-rewards-fpii.onrender.com/api/health` | `14:25:50Z` | `14:25:50Z` | `0` (`HTTP 200`) | `status=healthy, mode=atlas, connected=true, persistent=true, supportsTransactions=true, pingOk=true, latencyMs=233` |

```text
> Production JS bundle scan (dist/assets/index-By6dFDpq.js, 410904 bytes @ 2026-11-28T14:25:50Z)
AdminSecure123!:0 | Password123!:0 | admin@veloop.test:0 | demo@veloop.test:0 | /auth/demo-login:0 | 1-Click Demo Login:0 | evaluation-only sandbox:0
```

---

## 6. Isolated Practical Verification Transcript (`2026-11-28T13:35:21Z` & `2026-11-28T13:35:38Z`)

Executed against an isolated `MongoMemoryServer` + Express + Vite middleware server (`unset MONGODB_URI MONGODB_URL MONGO_URL`, zero Atlas records touched):

### 6.1 Wallet Credit, Debit & Duplicate Withdrawal Prevention
- **Test User Registered & Logged In:** `USR-1795872939688-3E89E0` (`POST /api/auth/register -> 201`, `POST /api/auth/login -> 200`; starter wallet `ves: 1000, spins: 2`).
- **Wallet Credit (`ADMIN_CREDIT`):** `TXN-1795872939770-27C311ED` (`+10,000 ves`, `balanceBefore: 1000`, `balanceAfter: 11000`, `journalGroupId: JRN-1795872939770-2D3CCEC8`).
- **Wallet Debit (`ADMIN_DEBIT`):** `TXN-1795872939793-6C3191B7` (`-500 ves`, `balanceBefore: 11000`, `balanceAfter: 10500`, `journalGroupId: JRN-1795872939793-5D18BE73`).
- **Daily Claim & Wheel:** `POST /api/wallet/claim-daily -> HTTP 200` (`ves: 10750, spins: 3`); `POST /api/wallet/spin -> HTTP 200` (`prize: 50 Tokens`, `ves: 10750, spins: 2`).
- **Transaction History & Double-Entry Ledger Parity:** `GET /api/wallet/transactions?page=1&limit=20 -> HTTP 200` (`10` records under `data`); `10 / 10` rows verified with `2` balanced `JournalEntry` legs each (`SUM(DEBIT) === SUM(CREDIT)`).
- **Concurrent Duplicate Withdrawal (`idempotencyKey`, `OPT-UPI-250` = `3,000 ves`):**
  - Parallel `POST /api/withdrawals` responses: Request 1 `HTTP 201` (`WTH-1795872939927-4332B287`), Request 2 `HTTP 201` (`WTH-1795872939927-4332B287`) — **identical record returned** (`same: true`).
  - Database verification: `wCount = 1`, `dCount = 1`, `rCount = 1` (`WITHDRAWAL_IDEMPOTENCY_REPLAY`), `vesBefore = 10750 -> vesAfter = 7750`.

### 6.2 `SandboxPaymentProvider` Approval, Rejection & Automatic Refund
- **Sandbox Approval (`WTH-1795872939927-4332B287`):** `status: "APPROVED"`, `providerMode: "SANDBOX_SIMULATED"`, `providerReferenceId: "SBX-UPI-1795872939990-0C4F64"` (`3,000 ves`; simulated only — zero real money sent).
- **Rejection & Automatic Refund (`WTH-1795872940002-58C4FB38`, `OPT-PP-005` = `5,000 ves` -> `$5 USD`):**
  - Submitted (`7750 -> 2750 ves`), then rejected (`reason: "Invalid test beneficiary email"`).
  - Observed `status: "REJECTED"`, `preRej: 2750 -> postRej: 7750`.
  - Refund ledger entry created: `TXN-1795872940036-DC820F18` (`type: "CREDIT"`, `source: "REFUND"`, `amount: 5000`, `journalGroupId: JRN-1795872940036-10CDCB64`, balanced 2-leg `JournalEntry` verified: `balanced: true`).
  - Audit trail sequence recorded: `USER_REGISTERED` $\rightarrow$ `ADMIN_WALLET_CREDIT` $\rightarrow$ `ADMIN_WALLET_DEBIT` $\rightarrow$ `WITHDRAWAL_REQUESTED` $\rightarrow$ `WITHDRAWAL_IDEMPOTENCY_REPLAY` $\rightarrow$ `WITHDRAWAL_APPROVED` $\rightarrow$ `WITHDRAWAL_REQUESTED` $\rightarrow$ `WITHDRAWAL_REJECTED_REFUNDED`.

### 6.3 Frontend SPA Routes & Backend Authorization Checks (`2026-11-28T13:35:23Z`)
- **SPA Routes Served (`HTTP 200` via Express + Vite middleware):** `/login:200`, `/register:200`, `/wallet:200`, `/payout:200`, `/transactions:200`, `/withdrawals:200`, `/api-docs:200`, `/admin:200`.
- **Health & Payout Catalog APIs:** `GET /api/health -> 200` (`mode=embedded, pingOk=true`), `GET /api/payout/methods -> 200` (`4` methods), `GET /api/payout/options -> 200` (`11` options).
- **RBAC Enforcement:** Unauthenticated `GET /api/wallet -> HTTP 401`; normal authenticated user (`role: 'user'`) blocked with **`HTTP 403`** across `/api/admin/users`, `/api/admin/withdrawals`, `/api/admin/audit-logs`, and `/api/admin/analytics`.

### 6.4 Same-Account Logout & Re-Login Persistence Verification (`2026-11-28T14:24:31Z`)
- **Test User:** `USR-1795875872572-EFF341` (isolated `MongoMemoryServer`, `unset MONGODB_URI MONGODB_URL MONGO_URL`).
- **Pre-Logout State:** Claimed daily bonus + credit + submitted withdrawal `WTH-1795875873085-C045B7CF` (`preBalanceVes: 3250`, `preTxCount: 8`, `withdrawalCount: 1`).
- **Session Revocation & Re-Login:** `POST /api/auth/logout -> HTTP 200`, stale bearer token rejected (`GET /api/wallet -> HTTP 401`), re-authenticated with same account -> `postBalanceVes: 3250`, `postTxCount: 8`, `postWithdrawalCount: 1` (`identicalAfterRelogin: true`).


