# VELOOP Rewards — Test Evidence Report

**Prepared For:** Technical & Milestone Verification  
**Verification Date (UTC):** `2026-11-23` (`06:33:06Z` – `06:35:18Z`)  
**Runtime Environment:** Node.js `v22.23.2` · npm `10.9.8` · Linux Sandbox Container (`MongoMemoryServer ^11.3.0`, `Mongoose ^9.12.1`, `Express ^4.21.2`)  
**Data Classification:** `SIMULATED_DEMO_DATA` (Local container tests run on embedded `MongoMemoryServer` with `productionDataConnected: false`; external Render deployment is verified connected to MongoDB Atlas with `connected=true`, `persistent=true`, preserving seeded `SIMULATED_DEMO_DATA` records; real payment integrations and actual VELOOP production data remain **NOT IMPLEMENTED / NOT CONNECTED**)  
**Scope:** Automated execution across core integration, withdrawal state-machine security, KPI validation (including KPI-34 replay telemetry), platform hardening (referral tracking, payout sandbox provider, DB health checks, input/NoSQL operator validation, non-wildcard CORS, and `NODE_ENV=production` demo-seeding guard), dependency security audit, TypeScript static checking, and Vite production bundling.

---

## 1. Executive Summary

| Verification Command | Purpose | Result | Details |
| :--- | :--- | :--- | :--- |
| `npm test` (`tsx test/runTests.ts`) | Primary 23-case core suite | **22 PASS · 0 FAIL · 1 NOT_TESTABLE** | `TC-01`–`TC-22` PASS (including `TC-19` Referral Conversion KPI); `TC-23` External Atlas DB remains **NOT_TESTABLE** inside isolated local/container test environment |
| `npm run test:security` (`tsx test/withdrawalSecurityTests.ts`) | Withdrawal state-machine & race condition suite | **6 PASS · 0 FAIL** | Covers `WS-01`–`WS-06` (`333ms` combined suite duration) |
| `npm run test:kpi` (`tsx test/kpiAnalyticsTests.ts`) | Schema-backed KPI & analytics accuracy suite | **6 PASS · 0 FAIL** | Covers `KPI-TEST-01`–`KPI-TEST-06` (including `duplicateIdempotencyBlockedCount`) |
| `npm run test:hardening` (`tsx test/platformHardeningTests.ts`) | Referral attribution, payout sandbox, DB health, seed guard & security suite | **9 PASS · 0 FAIL** | Covers `PH-01`–`PH-09` (`PH-08`: `MONGODB_URI` precedence & production `503` failure reporting; `PH-09`: `NODE_ENV=production` blocks demo seeding while preserving dev/test seeding) |
| `bun audit` (`v1.4.4`) | Lockfile dependency vulnerability check | **PASS (0 vulnerabilities)** | Checked `324 packages` cleanly (`2026-11-23T06:33Z`) |
| `npm run lint` (`tsc --noEmit`) | Strict TypeScript static type check | **PASS (0 errors)** | Clean compilation across backend, tests, and React frontend |
| `npm run build` (`vite build`) | Production client bundle verification | **PASS** | Vite production bundle compiles cleanly (`dist/`) |
| Render + MongoDB Atlas Deployment | External hosted staging/production runtime check | **Verified Healthy (External)** | Render deployment successful; Atlas connection reports `healthy`, `connected=true`, `persistent=true`, with existing Atlas demo records preserved and production seed guard active; stored wallet rewards, payouts, withdrawals, and analytics remain `SIMULATED_DEMO_DATA` |
| Browser / UI E2E Tests | Headless browser DOM & visual click tests | **NOT TESTABLE** | No Chromium/Chrome binary or Playwright/Puppeteer runner is installed in this sandbox container; React UI verified via source inspection, `tsc --noEmit`, `vite build`, and live Express smoke checks |

**Aggregate Automated Assertions:** `43 PASS` (`22 + 6 + 6 + 9`), `0 FAIL`, `1 NOT_TESTABLE` (`TC-23` in local/container runner), plus Browser E2E `NOT TESTABLE` in this container.

---

## 2. All 22 Passing Core Test Cases (`npm test` — `test/runTests.ts`)

Every passing case below executed against an in-process Express server bound to `127.0.0.1` (`createApp()`) backed by seeded embedded `MongoMemoryServer` collections (`veloop_rewards`).

| Test ID | Category | Test Case Description | Observed Actual Result | Duration | Timestamp (UTC) |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **TC-01** | Authentication | Register new user via `POST /api/auth/register` and initialize 5-currency wallet | `HTTP 201; userId=USR-1795415717723-4A7188; wallet=(1000 VEs, 0 SVEs, 10 Gems, 50 Tokens, 2 Spins)` | `147ms` | `2026-11-23T06:35:17.599Z` |
| **TC-02** | Authentication | Reject duplicate email registration via `POST /api/auth/register` | `HTTP 409: An account with this email already exists` | `5ms` | `2026-11-23T06:35:17.746Z` |
| **TC-03** | Authentication | Authenticate seeded admin and reject invalid password on `POST /api/auth/login` | `Bad password -> HTTP 401; Admin login -> HTTP 200 (role=admin)` | `198ms` | `2026-11-23T06:35:17.752Z` |
| **TC-04** | Authentication | Block suspended user login and authenticated endpoints | `HTTP 403 returned for suspended user USR-SUSP-1795415717951` | `178ms` | `2026-11-23T06:35:17.950Z` |
| **TC-05** | Authentication & RBAC | Enforce JWT authentication and prevent regular user from accessing `/api/admin/users` | `Unauth -> 401; Invalid JWT -> 401; Non-admin on /admin/users -> 403` | `15ms` | `2026-11-23T06:35:18.128Z` |
| **TC-06** | User Records | Normalize email casing on creation and audit conflicting user records via `GET /api/admin/user-conflicts` | `Email normalized (upper_1795415718144@veloop.test); conflict scan scanned 5 users -> 0 duplicates` | `9ms` | `2026-11-23T06:35:18.144Z` |
| **TC-07** | Wallet Balances | Verify multi-currency isolation across `ves`, `sves`, `gems`, `tokens`, `spins` | `Gems=45 while VEs=100, SVEs=200, Tokens=40, Spins=5` | `11ms` | `2026-11-23T06:35:18.153Z` |
| **TC-08** | Wallet Balances | Reject negative or zero credit/debit amounts in `WalletService` | `Negative credit rejected; Zero debit rejected; balance preserved at 500 VEs` | `2ms` | `2026-11-23T06:35:18.164Z` |
| **TC-09** | Rewards | Claim daily reward via `POST /api/wallet/claim-daily` | `HTTP 200; wallet updated to 1250 VEs and 3 Spins` | `16ms` | `2026-11-23T06:35:18.166Z` |
| **TC-10** | Rewards | Enforce 24h cooldown on second `POST /api/wallet/claim-daily` attempt | `HTTP 400 cooldown active: Daily reward already claimed today. Next reward available in 24h 0m.` | `8ms` | `2026-11-23T06:35:18.182Z` |
| **TC-11** | Rewards | Spin Fortune Wheel via `POST /api/wallet/spin` | `Won 500 VEs; Spins 3 -> 2` | `16ms` | `2026-11-23T06:35:18.190Z` |
| **TC-12** | Transactions | Verify double-entry `balanceBefore` and `balanceAfter` math across transactions | `Verified 4 ledger rows for exact before/after arithmetic` | `2ms` | `2026-11-23T06:35:18.206Z` |
| **TC-13** | Transactions | Filter & paginate ledger via `GET /api/wallet/transactions` | `Returned 2 filtered VEs CREDIT records (total=2)` | `9ms` | `2026-11-23T06:35:18.208Z` |
| **TC-14** | Withdrawals | Reserve VEs atomically on withdrawal and reject insufficient balance | `Reserved 3000 VEs (5000 -> 2000); second request rejected on insufficient funds` | `18ms` | `2026-11-23T06:35:18.217Z` |
| **TC-15** | Withdrawals | Prevent duplicate deductions when identical `idempotencyKey` is submitted within 60s | `Both requests returned WTH-1795415718239-3A35EB5B; wallet debited once (6000 -> 3000)` | `12ms` | `2026-11-23T06:35:18.236Z` |
| **TC-16** | Withdrawals & Admin | Approve pending withdrawal via `PATCH /api/admin/withdrawals/:id/approve` | `Withdrawal WTH-1795415718251-3D17207A -> APPROVED with reviewNote` | `26ms` | `2026-11-23T06:35:18.248Z` |
| **TC-17** | Withdrawals & Admin | Reject withdrawal via `PATCH /api/admin/withdrawals/:id/reject` and verify automatic VEs refund | `Rejected WTH-1795415718276-EDEAE24D; refunded 3000 VEs back to 4000 VEs with REFUND ledger entry` | `23ms` | `2026-11-23T06:35:18.274Z` |
| **TC-18** | Referrals | Credit `REFERRAL` source reward and verify referral metrics in `GET /api/admin/analytics` | `Referral VEs awarded=6500 across 2 txns` | `40ms` | `2026-11-23T06:35:18.297Z` |
| **TC-19** | Referrals | Calculate Referral Invite-to-Signup Conversion Rate KPI | `Invite + signup tracked (VEL-TC0A42AA8); converted=1/2 (50%, rewardRuleStatus=PENDING_BUSINESS_RULE)` | `140ms` | `2026-11-23T06:35:18.337Z` |
| **TC-20** | KPIs & Analytics | Verify `GET /api/admin/analytics` aggregations, date filtering, and simulated `dataOrigin` labeling | `HTTP 200; users=6, active=5, VEsCredits=33250, classification=SIMULATED_DEMO_DATA` | `14ms` | `2026-11-23T06:35:18.477Z` |
| **TC-21** | Database & ER | Validate ER referential integrity across `Users`, `Wallets`, `Transactions`, `Withdrawals`, and `PayoutOptions` | `User(1)->Wallet(1), User(1)->Tx(N), User(1)->Withdrawal(N), Withdrawal->PayoutOption resolved` | `6ms` | `2026-11-23T06:35:18.491Z` |
| **TC-22** | Database & ER | Verify admin manual credit creates `AuditLog` entry via `POST /api/admin/wallet/credit` | `Credited +25 tokens to USR-1795415717723-4A7188; AuditLog recorded (6b03dea6475eca94400ee478)` | `15ms` | `2026-11-23T06:35:18.497Z` |

*(Note: `VEsCredits` in `TC-20` varies between `32750`, `33250`, and `33750` depending on the randomized Fortune Wheel prize rolled in `TC-11`.)*

---

## 3. Supplementary Verification Suites (`20 PASS · 0 FAIL`)

### 3.1 Withdrawal State-Machine & Concurrency Suite (`npm run test:security`)
- `✓ [WS-01]` Prevent rejection/refund and re-approval after a withdrawal is `APPROVED` $\rightarrow$ **PASS** (`52ms`)
- `✓ [WS-02]` Prevent repeated rejection (double refund) and subsequent approval after `REJECTED` $\rightarrow$ **PASS** (`42ms`)
- `✓ [WS-03]` Block approval and rejection/refund on `CANCELLED` withdrawal $\rightarrow$ **PASS** (`32ms`)
- `✓ [WS-04]` Serialize concurrent approve and reject requests cleanly across multiple race trials $\rightarrow$ **PASS** (`82ms`)
- `✓ [WS-05]` Prevent double refund under concurrent identical rejection requests across multiple trials $\rightarrow$ **PASS** (`87ms`)
- `✓ [WS-06]` Serialize concurrent double-approval and allow transition from `PROCESSING` status $\rightarrow$ **PASS** (`27ms`)

### 3.2 Schema-Backed KPI & Analytics Suite (`npm run test:kpi`)
- `✓ [KPI-TEST-01]` Verify exact values for KPIs 18, 19, 25, 28, 30, 31, 33 and separated VEs/all-currency counts on seeded demo data (plus `duplicateIdempotencyBlockedCount === 0`) $\rightarrow$ **PASS** (`39ms`)
- `✓ [KPI-TEST-02]` Enforce mixed-currency isolation, `COMPLETED` status filter, `ADMIN_CREDIT` share, and `REFUND` non-reward/non-payout rules $\rightarrow$ **PASS** (`55ms`)
- `✓ [KPI-TEST-03]` Verify zero-balance user excluded from KPI-18 and missing-wallet user captured in KPI-19 and KPI-31 $\rightarrow$ **PASS** (`133ms`)
- `✓ [KPI-TEST-04]` Detect corrupted `balanceAfter` math in KPI-30 and unlogged wallet balance drift in KPI-31 $\rightarrow$ **PASS** (`23ms`)
- `✓ [KPI-TEST-05]` Enforce symmetrical UTC `00:00:00.000Z` to `23:59:59.999Z` boundaries for `startDate` and `endDate` $\rightarrow$ **PASS** (`18ms`)
- `✓ [KPI-TEST-06]` Return safe zero values without `NaN` or `Infinity` on empty collections (HTTP + `AnalyticsService`) $\rightarrow$ **PASS** (`46ms`)

### 3.3 Referral, Payout Sandbox, DB, Seed Guard & Security Hardening Suite (`npm run test:hardening`)
- `✓ [PH-01]` Assign unique `referralCode` at registration, validate publicly, and track referral invites $\rightarrow$ **PASS** (`128ms` latest re-run)
- `✓ [PH-02]` Block self-referral invites, self-referral attribution, and invalid referral codes $\rightarrow$ **PASS** (`15ms` latest re-run)
- `✓ [PH-03]` Attribute referred signup with `rewardRuleStatus=PENDING_BUSINESS_RULE` (`0` auto VEs), prevent duplicates, and expose via admin API $\rightarrow$ **PASS** (`132ms` latest re-run)
- `✓ [PH-04]` Snapshot `Withdrawal.payoutCurrency`, record `SandboxPaymentProvider` reference on approve, serialize concurrent duplicate `idempotencyKey`, and track `KPI-34` (`duplicateIdempotencyBlockedCount`) $\rightarrow$ **PASS** (`45ms` latest re-run)
- `✓ [PH-05]` Enforce mass-assignment blocking, currency allowlist, finite bounds, pagination clamping, ReDoS escape, and security headers $\rightarrow$ **PASS** (`23ms` latest re-run)
- `✓ [PH-06]` Report live DB ping, persistent/sandbox classification in `/api/health`, and mask URI secrets safely $\rightarrow$ **PASS** (`5ms` latest re-run)
- `✓ [PH-07]` Block NoSQL operator objects across auth/query/admin routes, handle missing resources, and enforce non-wildcard CORS $\rightarrow$ **PASS** (`33ms` latest re-run)
- `✓ [PH-08]` Prioritize `MONGODB_URI` over `MONGODB_URL`, preserve special characters unchanged, mask unencoded `@` passwords, and report `503` Atlas failure in production without embedded fallback $\rightarrow$ **PASS** (`5023ms` latest re-run)
- `✓ [PH-09]` Block automatic demo seeding in `NODE_ENV=production` (`0` rows created across all 7 collections via `seedInitialData` & `seedIfAllowed`) and preserve development/test seeding behavior $\rightarrow$ **PASS** (`997ms` latest re-run)

---

## 4. Detailed Analysis of `NOT_TESTABLE` Items (`TC-23` & Browser E2E)

### 4.1 `TC-23` — Verify Live Connection to External VELOOP Production MongoDB Atlas Cluster
- **Status inside Local/Container Test Environment:** `NOT_TESTABLE` (`2026-11-23T08:23:44.705Z`, `0ms` latest run)
- **Observed Container Output:** `NOT TESTABLE: Running in embedded mode (External MONGODB_URL/MONGODB_URI not configured or IP not whitelisted in sandbox container).`
- **Why It Cannot Be Tested Inside the Local/Container Runner:**
  1. Ephemeral AI Studio/sandbox containers use dynamic outbound IPs that are not allowlisted on MongoDB Atlas Network Access (`IP_ALLOWLIST_OR_TIMEOUT`), so `connectDB()` falls back to embedded `MongoMemoryServer` when running `npm test` inside the container.
- **External Hosted Render Deployment Verification (Confirmed):**
  - Outside the container, the hosted Render service has been successfully deployed with `MONGODB_URI` and Atlas IP allowlisting, reporting MongoDB Atlas **healthy (`connected=true`, `persistent=true`)**, preserving existing Atlas demo data (`SIMULATED_DEMO_DATA`), and enforcing the `NODE_ENV=production` demo-seeding guard (`PH-09`).
  - **Important Simulation Notice:** All wallet rewards, payouts, withdrawals, and analytics on both sandbox and Atlas remain **`SIMULATED_DEMO_DATA`**. Real payment integrations (`RazorpayX`/`Cashfree`/`PayPal`) and actual VELOOP production data feeds remain **NOT IMPLEMENTED / NOT CONNECTED**.

### 4.2 Browser / UI E2E Execution
- **Status:** `NOT TESTABLE` in this container.
- **Why:** Checked binary availability (`which playwright chromium google-chrome`): no headless Chromium binary, Playwright, or Cypress package is installed in the container.
- **Verification Completed Instead:** `tsc --noEmit` across all `/src` TSX files (`0` errors), `npm run build` (`vite build` $\rightarrow$ `638ms`), grep check confirming `0` `alert(` calls in `/src`, and live Express port-3000 smoke verification.

---

## 5. Build, Audit & TypeScript Outputs Captured During Verification

```text
> bun audit
bun audit v1.4.4
0 vulnerabilities (checked 324 packages in 135.00ms)

> react-example@0.0.0 lint
> tsc --noEmit
(exit code 0 — 0 errors)

> react-example@0.0.0 build
> vite build
dist/index.html                   0.95 kB │ gzip:   0.42 kB
dist/assets/index-5EqRt4vn.css   54.09 kB │ gzip:   9.66 kB
dist/assets/index-BnV3uSxQ.js   686.62 kB │ gzip: 173.40 kB
✓ built in 638ms
```
