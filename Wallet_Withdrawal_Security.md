# VELoop Rewards – Wallet Balance Integrity, Transaction Handling & Withdrawal Security Audit

> **Verification Scope:** Every technical claim below was verified directly by inspecting `/server/services/walletService.ts`, `/server/services/journalService.ts`, `/server/services/payoutService.ts`, `/server/utils/dbTransaction.ts`, `/server/models/*.ts`, `/server/routes/*.ts`, `/server/middleware/auth.ts`, `/server/middleware/rateLimiter.ts`, and `/src/utils/csvExport.ts`. All Phase P0 and finalization hardening fixes are verified by **`npm test` (`22 PASS`), `npm run test:security` (`WS-01`–`WS-07`: `7 PASS`), `npm run test:kpi` (`7 PASS`), `npm run test:hardening` (`9 PASS`), `npm run test:p0` (`P0-01`–`P0-12`: `12 PASS`), and `npm run test:replset` (`RS-01`–`RS-04`: `4 PASS`)**. Enterprise items noted in Section 5 remain future commercial upgrades.

---

## 1. Wallet Balance & Double-Entry Journal Integrity

### 1.1 Pre-Mutation Balance & Input Validation
- **Service-Layer Amount & Currency Guards (`WalletService.creditWallet`, `WalletService.debitWallet`, `WalletService.validateBalance` in `/server/services/walletService.ts`):**
  - Enforces runtime `assertValidCurrency(currency)` against `VALID_CURRENCIES = Set(['ves', 'sves', 'gems', 'tokens', 'spins'])` and rejects non-finite (`!Number.isFinite(amount)` — blocking `NaN` and `Infinity`) or non-positive (`amount <= 0`) numbers prior to issuing any database mutation.
- **Schema-Level Constraints (`/server/models/Wallet.ts`):**
  - Each wallet is uniquely bound 1:1 to a user (`userId: { type: String, required: true, unique: true, index: true }`).
  - All five isolated currencies (`ves`, `sves`, `gems`, `tokens`, `spins`) enforce `type: Number, required: true, default: 0, min: 0`.
  - `WalletService.getWallet()` uses atomic `findOneAndUpdate(..., { $setOnInsert }, { upsert: true, returnDocument: 'after' })` with duplicate-key recovery so concurrent first-time initialization never throws `E11000` (`P0-03`).

### 1.2 Insufficient Balance Protection
- **`WalletService.debitWallet()` (`/server/services/walletService.ts`):**
  - Executes a conditional atomic update inside the active `ClientSession` (when transactional):
    ```ts
    Wallet.findOneAndUpdate(
      { userId, [currency]: { $gte: amount } },
      { $inc: { [currency]: -amount } },
      { returnDocument: 'after', session }
    )
    ```
  - If the user lacks sufficient balance (or the wallet does not exist), MongoDB matches zero documents and returns `null`. `debitWallet()` reads the wallet balance only to construct a descriptive `Insufficient <CURRENCY> balance` error and throws without modifying any balance.

### 1.3 Replica-Set `ClientSession` Transactions vs. Standalone Rollback Reality
- **Replica Set / MongoDB Atlas (`runInTransaction()` in `/server/utils/dbTransaction.ts`):**
  - Detects replica-set capability via `hello` command (`getSupportsTransactions()`). When active (MongoDB Atlas and `MongoMemoryReplSet`), `WalletService`, `PayoutService`, `/api/auth/register`, and admin wallet routes wrap `Wallet`, `WalletTransaction`, `JournalEntry`, `Withdrawal`, `Referral`, and `AuditLog` writes inside true multi-document `ClientSession` ACID transactions (`RS-01`–`RS-04` **PASS**).
- **Standalone Sandbox (`MongoMemoryServer`):**
  - Single standalone `mongod` nodes do not support oplog transactions (`transactional: false`). To keep standalone dev/test runs consistent, `WalletService`, `PayoutService`, `/api/wallet/spin`, `/api/wallet/credit`, and `/api/admin/wallet/*` implement structured compensating rollbacks on error (verified in `P0-03`, `P0-05`, `P0-09`, `P0-10`, and `WS-07`).
  - *Honest Architectural Limitation:* Compensating cleanups on standalone nodes catch database/application errors cleanly in runtime handlers, but cannot match native replica-set ACID durability if the Node.js process is terminated abruptly (`SIGKILL`) mid-flight. Production deployments **must** run against a replica-set cluster (such as MongoDB Atlas).

---

## 2. Transaction & Balanced Double-Entry Journal Handling

### 2.1 `balanceBefore` / `balanceAfter` & Per-Currency Balanced `JournalEntry` Groups
- **Ledger & Journal Creation (`WalletService` + `JournalService`):**
  - Immediately after `Wallet.findOneAndUpdate(..., { returnDocument: 'after' })` returns `updatedWallet`, `balanceBefore` and `balanceAfter` are computed deterministically (`balanceAfter - amount` for credit; `balanceAfter + amount` for debit).
  - Every `WalletTransaction` (`transactionId`, `journalGroupId`, `referenceType`, `status: 'COMPLETED'`) is paired with balanced double-entry `JournalEntry` legs (`DEBIT` = `CREDIT` per `(journalGroupId, currency)`) across user accounts (`USER:<userId>`) and platform accounts (`PLATFORM:REWARD_ISSUANCE`, `PLATFORM:ESCROW_LIABILITY`, `PLATFORM:ADMIN_TREASURY`, `PLATFORM:GAME_POOL`).
  - Unbalanced postings are explicitly rejected (`P0-01`), and signup starter balances record 4 matching `BONUS` `WalletTransaction` rows with 4 balanced journal groups (`P0-02`).

### 2.2 Reward & Ledger Route Flows (`/server/routes/walletRoutes.ts`)
- **`GET /api/wallet` & `GET /api/wallet/summary`:** Scoped strictly to `req.user!.userId` from the verified JWT. Empty credit ledgers safely return `totalEarnedVes: 0` (never falling back to `wallet.ves`), and `pendingWithdrawals` includes both `PENDING` and `PROCESSING` requests (`P0-04`).
- **`GET /api/wallet/transactions`:** Scoped to `req.user!.userId` with paginated (`limit` capped at `100`) filtering by `currency`, `type`, and `source`.
- **`POST /api/wallet/claim-daily`:** Uses an atomic `Wallet.findOneAndUpdate` cooldown claim filter on `lastDailyClaimAt` (`$eq: null` or `<= 24h ago`) inside `runInTransaction()`, blocking parallel double-claims (`5` concurrent calls $\rightarrow$ `1` win, `4` blocked in `P0-03`).
- **`POST /api/wallet/spin`:** Atomically debits `-1 spin` and executes inside `runInTransaction()`; if mid-flight prize crediting fails on standalone mode, automatically refunds `+1 spin` with balanced reversal ledger/journal entries (`P0-03`).

---

## 3. Withdrawal Security & Lifecycle

### 3.1 Withdrawal Reservation (`POST /api/withdrawals` -> `PayoutService.requestWithdrawal`)
- **Mapped Code:** `/server/routes/withdrawalRoutes.ts` (lines 9–47) -> `/server/services/payoutService.ts` (lines 83–153) -> `/server/models/Withdrawal.ts`.
- **Flow:**
  1. Enforces `authenticateToken` + in-memory `rateLimiter` (`maxRequests: 25` per `10000ms`), binding ownership to `req.user!.userId` (ignoring any client-supplied `userId`).
  2. Requires `optionId` and `payoutDetails`.
  3. Checks `idempotencyKey` (if provided).
  4. Fetches `PayoutOption.findOne({ optionId })` and verifies existence and `option.active === true`. **Server-authoritative pricing:** `currencyAmount` (`option.requiredAmount`) and `payoutAmount` (`option.payoutValue`) come exclusively from the server-side `PayoutOption` record, never from client request values.
  5. Validates `payoutDetails` format via `PayoutService.validatePayoutDetails()` (checks `@` for UPI; email regex for PayPal, Amazon, and Google Play).
  6. Generates `withdrawalId` (`WTH-<timestamp>-<8-char-UUID>`).
  7. Atomically reserves spendable `'ves'` immediately via `WalletService.debitWallet({ userId, currency: 'ves', amount: option.requiredAmount, source: 'WITHDRAWAL', referenceId: withdrawalId })`.
  8. Inserts `Withdrawal` (`status: 'PENDING'`, `transactionId: debitResult.transaction.transactionId`).
  9. Inserts `AuditLog` (`action: 'WITHDRAWAL_REQUESTED'`).

### 3.2 Approval, Rejection & Refund Flows (`/server/routes/adminRoutes.ts` & `PayoutService`)
- **Approval (`PATCH /api/admin/withdrawals/:id/approve` -> `PayoutService.approveWithdrawal`):**
  - Protected by `authenticateToken` + `requireAdmin`, wrapped in `runInTransaction()`. Captures `previousDoc` via `{ returnDocument: 'before' }`.
  - Only `PENDING` or `PROCESSING` withdrawals transition to `APPROVED`. Executes `SandboxPaymentProvider.executePayout()` and writes `AuditLog` (`WITHDRAWAL_APPROVED`); on standalone failure (including `AuditLog.create` failure in `WS-07`), restores the exact prior `PENDING` or `PROCESSING` status and clears settled metadata.
- **Rejection & Automated Single-Refund (`PATCH /api/admin/withdrawals/:id/reject` -> `PayoutService.rejectWithdrawal`):**
  - Protected by `authenticateToken` + `requireAdmin`; requires a non-empty trimmed `rejectionReason`.
  - Captures `previousDoc` atomically, transitions `{ withdrawalId, status: { $in: ['PENDING', 'PROCESSING'] } } -> 'REJECTED'`, checks no prior `REFUND` transaction exists, credits 100% VEs (`WalletService.creditWallet` + balanced `JournalEntry`), and writes `AuditLog` (`WITHDRAWAL_REJECTED_REFUNDED`). If `creditWallet()` or `AuditLog.create()` fails on standalone mode (`WS-07`), reverts status to `previousDoc.status` (`PENDING`/`PROCESSING`) and removes/reverses the standalone refund balance, `WalletTransaction`, and `JournalEntry`.

### 3.3 Concurrent Idempotency Prevention (`PayoutService.requestWithdrawal` & `IdempotencyLock`)
- **Dual-Strategy Concurrency Serialization:**
  - **Under Replica-Set / Atlas (`RS-03` `PASS`):** Partial unique index `{ userId: 1, idempotencyKey: 1 }` on `Withdrawal`; losing concurrent transactions hit `11000`, abort the transaction cleanly (leaving zero partial debits/journals), and return the winning withdrawal record outside the aborted transaction.
  - **Under Standalone Node (`P0-09` `PASS`):** Pre-acquires a unique `IdempotencyLock` (`{ userId, idempotencyKey }`) **before** calling `debitWallet()`, releasing the lock on pre-creation failure and polling/returning the winning withdrawal on duplicate collisions — eliminating speculative debits and correction journals entirely. Both paths record `AuditLog` (`WITHDRAWAL_IDEMPOTENCY_REPLAY`) for `KPI-34`.

---

## 4. Authentication, JWT Revocation, Lockout & Admin Controls

- **JWT Verification & Revocation (`authenticateToken` in `/server/middleware/auth.ts`):**
  - Extracts `Bearer <token>`, verifies signature with `jwt.verify(token, JWT_SECRET)`, queries MongoDB (`User.findOne({ userId })`) on every request, checks `user.accountStatus === 'active'` (`403` when suspended/locked), **and compares `decoded.tokenVersion === user.tokenVersion`** (`401` on mismatch).
  - `tokenVersion` increments on `POST /api/auth/logout`, `POST /api/auth/change-password`, and admin status changes (`PATCH /api/admin/users/:id/status`), immediately revoking stale JWTs (`P0-07`).
- **Password Policy, Brute-Force Lockout & Demo Guard (`/server/routes/authRoutes.ts` & React client):**
  - Enforces `8–128` characters with uppercase, lowercase, and digit requirements (`P0-02`).
  - Tracks `failedLoginAttempts` and sets a temporary 15-minute `lockUntil` lockout (`HTTP 423`) after 5 consecutive wrong passwords (`P0-07`).
  - `POST /api/auth/demo-login` is blocked (`403`) whenever `NODE_ENV === 'production'` or `ALLOW_DEMO_LOGIN === 'false'`, and `/vite.config.ts` ensures production Vite builds exclude all demo credentials, `/auth/demo-login`, and 1-click login buttons even if `NODE_ENV=development` is set in the build shell (`P0-06`).
- **Admin RBAC & Rate Limiting (`/server/middleware/rateLimiter.ts`):**
  - Rate limiters protect `/register`, `/login`, `/referrals/validate/:code`, `/claim-daily`, `/spin`, `/withdrawals`, and `/admin/*` (`P0-08`).

---

## 5. Status of Audited Security Risks & Remaining Enterprise Items

1. **[RESOLVED] Multi-Document `ClientSession` Transactions + Standalone Rollback Parity (`runInTransaction`):** Verified in `test:replset` (`RS-01`–`RS-04`) and standalone rollback tests (`P0-05`, `P0-10`, `WS-07`). Standalone single-node `MongoMemoryServer` still lacks OS-crash ACID durability compared to Atlas replica sets.
2. **[RESOLVED] Daily Reward Race, Wallet Upsert Race & Spin Failure Refund:** Fixed with atomic `lastDailyClaimAt` claim filter, `upsert: true` `getWallet`, and mid-flight spin prize refund (`P0-03`).
3. **[RESOLVED] Concurrent Duplicate `idempotencyKey` Races (`RS-03`, `P0-09`) & Withdrawal Status/Audit Rollback (`WS-01`–`WS-07`):** Verified zero double-refunds, zero speculative debits, and exact prior-status (`PENDING`/`PROCESSING`) preservation.
4. **[RESOLVED] Auth Hardening, Revocation, Lockout & Production Bundle Cleanup (`P0-02`, `P0-06`, `P0-07`, `P0-08`):** Verified `tokenVersion` revocation, `423` lockout, strong password rules, expanded rate limits, and zero client-bundled secrets.
5. **[RESOLVED] CSV Formula Injection Neutralization (`/src/utils/csvExport.ts`):** Sanitizes leading `=`, `+`, `-`, `@`, tab, and CR payloads on strings while keeping numeric values intact (`P0-11`).
6. **Remaining Enterprise Production Upgrades (Post-Internship):**
   - Replace in-memory `Map` rate limiter with Redis-backed shared limits when running multiple horizontally scaled API pods.
   - Add Admin MFA/SSO, Gateway Webhook HMAC signature verification, and native MongoDB `$group` analytics pipelines at commercial scale.

---

## 6. Source File Reference Map

| Mechanism / Area | Verified File & Symbol |
| :--- | :--- |
| Atomic balance updates, `upsert`, `$gte` debit guard, `before`/`after` | `/server/services/walletService.ts` (`WalletService`) |
| Balanced per-currency double-entry `JournalEntry` postings | `/server/services/journalService.ts` (`JournalService`), `/server/models/JournalEntry.ts` |
| Replica-set `ClientSession` helper | `/server/utils/dbTransaction.ts` (`runInTransaction`) |
| Withdrawal reservation, `IdempotencyLock`, approve, reject/refund, rollback | `/server/services/payoutService.ts`, `/server/models/Withdrawal.ts`, `/server/models/IdempotencyLock.ts` |
| Daily claim atomic lock, Fortune Wheel spin refund, admin credit/debit tx | `/server/routes/walletRoutes.ts` |
| Admin approvals, user status moderation, all-status options, audit filter/page | `/server/routes/adminRoutes.ts` |
| JWT `tokenVersion` verification, lockout, rate limiter, CSV export guard | `/server/middleware/auth.ts`, `/server/middleware/rateLimiter.ts`, `/server/routes/authRoutes.ts`, `/src/utils/csvExport.ts` |
| Automated security, P0 & replica-set verification suites | `/test/withdrawalSecurityTests.ts`, `/test/p0ReliabilitySecurityTests.ts`, `/test/replicaSetTransactionTests.ts` |

---

## 7. Automated Security Verification Summary (`61 PASS · 0 FAIL · 1 NOT_TESTABLE`)

Executed across all 6 suites (`npm test`: `22 PASS, 1 NOT_TESTABLE [TC-23]`; `test:security`: `7 PASS`; `test:kpi`: `7 PASS`; `test:hardening`: `9 PASS`; `test:p0`: `12 PASS`; `test:replset`: `4 PASS`):

| Test ID | Scenario Verified | Result | Verified Outcome |
| :--- | :--- | :---: | :--- |
| **WS-01** | Approve `PENDING` withdrawal -> attempt `reject` and repeat `approve` | `PASS` | Approval succeeded (`200`); subsequent `reject` & repeat `approve` blocked (`400`); `0` `REFUND` rows. |
| **WS-02** | Reject `PENDING` withdrawal -> attempt repeat `reject` & `approve` | `PASS` | First reject refunded once (`1000 -> 4000 VEs`); repeat `reject` & post-reject `approve` blocked (`400`). |
| **WS-03** | Attempt `approve` and `reject` on a `CANCELLED` withdrawal | `PASS` | Both blocked (`400`); status remained `CANCELLED`; `0` `REFUND` entries. |
| **WS-04** | Concurrent `approve` + `reject` race (`Promise.all`, 3 trials) | `PASS` | Strictly `1` won (`200`) and `1` blocked (`400`) in all 3 trials; `AuditLog` count = `1`. |
| **WS-05** | Concurrent double-rejection race (`Promise.all`, 3 trials) | `PASS` | Strictly `1` won (`200`) and `1` blocked (`400`); refunded strictly once (`4000 VEs`). |
| **WS-06** | Concurrent double-approval & `PROCESSING` transition | `PASS` | `PROCESSING` withdrawal approved once (`200`), duplicate blocked (`400`), `AuditLog` count = `1`. |
| **WS-07** | Standalone `AuditLog` failure during `approve` / `reject` | `PASS` | Restored `PROCESSING` on failed approve without `providerReferenceId`; reversed `REFUND` balance (`4000 -> 1000`), ledger & status (`PENDING`) on failed reject. |
| **P0-01..P0-12** | Balanced journals, claim/upsert/spin races, `tokenVersion` revocation, lockout, `IdempotencyLock`, route rollbacks, CSV sanitization | `PASS` | All 12 Phase P0 reliability and security checks passed cleanly. |
| **RS-01..RS-04** | Isolated `MongoMemoryReplSet` `ClientSession` commit/abort tests | `PASS` | Verified real multi-document ACID commit, `AuditLog`/`JournalEntry` abort, concurrent duplicate `11000` tx recovery, and failed signup abort. |

