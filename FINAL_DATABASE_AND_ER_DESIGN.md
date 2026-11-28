# VELOOP Rewards — Final Database & ER Design Summary

**GitHub Repository:** [`https://github.com/bindhusrigunji/veloop-rewards-updated`](https://github.com/bindhusrigunji/veloop-rewards-updated) (`main`, remote HEAD `3a83926`)  
**Live Render Deployment:** [`https://veloop-rewards-fpii.onrender.com/`](https://veloop-rewards-fpii.onrender.com/) (`GET /api/health` verified `2026-11-28T14:25:50Z`: `HTTP 200 healthy`, MongoDB Atlas `connected: true`, `persistent: true`, `supportsTransactions: true`, `envSource: MONGODB_URI`, `duplicateEnvVarsDetected: false`)  
**Complete Schema & ER Specs:** [`Database_design.md`](./Database_design.md) · [`ER_Relationship_Validation.md`](./ER_Relationship_Validation.md)

---

## 1. MongoDB Persistence Architecture & Environment Behavior

| Environment / Mode | Storage Engine | Persistence | Transaction Model | Seeding & Safety Rule |
| :--- | :--- | :---: | :--- | :--- |
| **Hosted Production (`NODE_ENV=production`)** | External **MongoDB Atlas** (`MONGODB_URI` priority over `MONGODB_URL`) | **Persistent** (`connected: true`) | Native `ClientSession` ACID tx (`supportsTransactions: true`) | `seedIfAllowed()` / `seedInitialData()` strictly **block** auto-seeding demo data (`PH-09`); embedded fallback disabled (`503` on Atlas failure, `PH-08`). |
| **Local / Container Dev & Test (`NODE_ENV !== 'production'`)** | Embedded `MongoMemoryServer` (`^11.3.0`) & `MongoMemoryReplSet` (`test:replset`) | **Ephemeral** (`SIMULATED_SANDBOX_FALLBACK`) | `MongoMemoryReplSet` tx (`RS-01`–`RS-04`); structured compensating rollbacks on standalone nodes | Seeds demo fixture accounts only when `User.countDocuments() === 0`; local container `TC-23` Atlas check stays **`NOT TESTABLE`** (ephemeral IP not allowlisted). |

---

## 2. Implemented 9-Collection Model & ER Validation Summary

Because MongoDB is non-relational (no DB-level `FOREIGN KEY` constraints), all implemented ER links below are **application-enforced** in Mongoose schemas & services (`IMPLEMENTED AND VERIFIED`):

1. **`users` (`User`)** ↔ **`wallets` (`Wallet`)** (`1:1`, `ER-01`): Unique `userId`, lowercase trimmed `email`, `referralCode` (`VEL-*`), `referredByUserId`, `tokenVersion`, `failedLoginAttempts`, and 5 isolated non-negative currency balances (`ves`, `sves`, `gems`, `tokens`, `spins`).
2. **`users`** → **`wallettransactions` (`WalletTransaction`)** (`1:N`, `ER-02`): Immutable ledger rows with `transactionId`, `balanceBefore`, `balanceAfter`, `journalGroupId`, `referenceType`, and `status`.
3. **`wallettransactions`** ↔ **`journalentries` (`JournalEntry`)** (`1:2+`, `ER-09`): Double-entry legs across `USER:*` and platform accounts (`PLATFORM:REWARD_ISSUANCE`, `PLATFORM:ESCROW_LIABILITY`, `PLATFORM:ADMIN_TREASURY`, `PLATFORM:GAME_POOL`); enforces `SUM(DEBIT) === SUM(CREDIT)` per `(journalGroupId, currency)` (`P0-01`, `P0-02`).
4. **`users`** → **`withdrawals` (`Withdrawal`)** (`1:N`, `ER-03`) & **`payoutoptions` (`PayoutOption`)** (`N:1`, `ER-04`): Captures `payoutCurrency` (`INR`/`USD`/`EUR`), `providerMode: 'SANDBOX_SIMULATED'`, `providerReferenceId` (`SBX-*`), and partial unique `{ userId, idempotencyKey }`.
5. **`withdrawals`** ↔ **`wallettransactions`** (`1:1` debit + `0..1` refund, `ER-05`) + **`idempotencylocks` (`IdempotencyLock`)**: Atomic reservation on creation, single `REFUND` credit on rejection, and standalone race lock (`P0-09`, `WS-01`–`WS-07`).
6. **`users`** → **`auditlogs` (`AuditLog`)** (`1:N`, `ER-06`) & **`referrals` (`Referral`)** (`1:N`, `ER-07`): Immutable operational audit log (`updatedAt: false`) and duplicate/self-referral-protected invite tracking (`rewardAmountVes: 0`, `PENDING_BUSINESS_RULE`).
7. **Untestable / Missing External Relations (`ER-08` — `NOT IMPLEMENTED`):** `AdRevenue`, `SessionLogs`, `TaskEvents`, `FeatureEvents`, live gateway settlement webhooks, `dataOrigin` partitioning, and `user_reconciliation_queue` do not exist yet.

---

## 3. Master User Conflict Strategy & Legacy Atlas Migration (`migrate:atlas`)

- **Conflict Detection (`GET /api/admin/user-conflicts`):** Audits duplicate normalized emails and missing/orphan wallets non-destructively without overwriting balances (`0` duplicates in verified tests). Authoritative source precedence (`Auth/SSO` vs `Rewards Core`) requires **`NEEDS BUSINESS CONFIRMATION`**.
- **Legacy Migration (`/server/scripts/migrateLegacyAtlas.ts`, `P0-12`):** Defaults to read-only dry-run (`npm run migrate:atlas`), halts on conflicts, preserves `passwordHash` and `Wallet` balances untouched, backfills balanced `JournalEntry` legs (`LEGACY_BACKFILL`), and requires explicit Atlas snapshot backup + mentor approval (`NEEDS BUSINESS CONFIRMATION`) before running `npm run migrate:atlas -- --apply --confirm-atlas-migration`.
