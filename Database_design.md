# VELoop Rewards – Database Design, MongoDB Architecture & Conflicting User Records Strategy

> **Scope & Environment Notice:** Verified directly against `/server/db.ts`, `/server.ts`, `/server/models/*.ts`, `/server/services/*.ts`, `/server/seed/seedData.ts`, and `/server/routes/adminRoutes.ts` (`https://github.com/bindhusrigunji/veloop-rewards-updated`, branch `main` at `3a83926`). On hosted Render (`https://veloop-rewards-fpii.onrender.com/`), `GET /api/health` (`2026-11-28T14:25:50Z`) returns `HTTP 200 healthy` with MongoDB Atlas (`connected: true`, `persistent: true`, `supportsTransactions: true`), preserving **`SIMULATED_DEMO_DATA`** with `NODE_ENV=production` auto-seeding disabled. Automated test suites stand at **`61 PASS · 0 FAIL · 1 NOT_TESTABLE`** (`TC-23` inside container); responsive mobile checks are **`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION`**, live Admin UI walkthrough is **`WAITING FOR AUTHORIZED MENTOR ACCOUNT`**, `migrate:atlas --apply` and identity conflict precedence require **`NEEDS BUSINESS CONFIRMATION`**, and real payment gateways plus production data feeds remain **`NOT IMPLEMENTED`**.

---

## 1. MongoDB, Mongoose & Embedded Database Architecture

### 1.1 What MongoDB Is
MongoDB is a **NoSQL, document-oriented database** that stores application records as flexible BSON/JSON-like documents grouped into collections rather than rigid SQL tables with database-enforced foreign keys. In VELoop Rewards, MongoDB stores **nine core collections**: `users`, `wallets`, `wallettransactions`, `journalentries`, `withdrawals`, `payoutoptions`, `auditlogs`, `referrals`, and `idempotencylocks`.

### 1.2 What Mongoose Does in This Project
The backend uses **Mongoose (`^9.12.1`)** as its Object Data Modeling (ODM) layer between Express/TypeScript services and MongoDB:
- **Schema & Data Validation (`/server/models/*.ts`):** Enforces field types, required attributes, enum values (e.g., `role`, `accountStatus`, `currency`, `type`, `status`, `providerMode`), numeric lower bounds (`min: 0`, `min: 1`), string normalization (`email: { lowercase: true, trim: true }`), and automatic lifecycle timestamps (`createdAt`, `updatedAt`).
- **Indexing:** Defines unique indexes on business keys (`userId`, `email`, `referralCode`, `transactionId`, `journalGroupId` leg keys, `withdrawalId`, `optionId`, `referralId`), compound query indexes (`{ userId: 1, createdAt: -1 }` on transactions; `{ userId: 1, requestedAt: -1 }` on withdrawals), and partial/composite unique indexes (`{ userId: 1, idempotencyKey: 1 }` on `withdrawals` & `idempotencylocks`; `refereeUserId` and active `refereeEmail` on `referrals`).
- **Atomic Operations & `ClientSession` Transactions (`/server/utils/dbTransaction.ts` & `/server/services/*.ts`):**
  - Single-document atomic updates in `WalletService` (`getWallet` upsert with `$setOnInsert`, `$inc` + `$gte` debit guards, and `Wallet.lastDailyClaimAt` atomic cooldown claims).
  - Multi-document mutations (`WalletService`, `PayoutService`, `authRoutes` signup, and admin wallet adjustments) execute inside `runInTransaction()` using Mongoose `ClientSession` (`startSession` + `withTransaction`) whenever connected to a replica set (MongoDB Atlas or `MongoMemoryReplSet`, verified by `test:replset`), and apply structured compensating rollbacks when running on a standalone node (`MongoMemoryServer` sandbox).

### 1.3 How `MongoMemoryServer` Is Used
The project includes **`mongodb-memory-server` (`^11.3.0`)** in `/server/db.ts` to run an embedded, in-memory `mongod` engine (`dbName: 'veloop_rewards'`) inside non-production Node.js runtimes (`NODE_ENV !== 'production'`):
- **Zero-Setup Dev/Test Sandbox Runtime:** Allows the Express + Mongoose + React stack to boot locally or in isolated containers without Atlas IP allowlist access. Additionally, `/test/replicaSetTransactionTests.ts` spawns an isolated `MongoMemoryReplSet` (`RS-01`–`RS-04`) to test true MongoDB replica-set `ClientSession` commit/abort transactions.
- **Guarded Demo Seeding (`/server/seed/seedData.ts` & `/server.ts`):** `server.ts` calls `seedIfAllowed({ dbConnected, env })`. Both `seedIfAllowed()` and `seedInitialData()` strictly check `isProductionEnvironment(env)` (`NODE_ENV=production`) and immediately refuse to auto-seed in production (`SKIPPED_PRODUCTION_ENV`). In `development` / `test` (`NODE_ENV !== 'production'`), when `User.countDocuments() === 0`, it seeds `2` demo users (`demo@veloop.test`, `admin@veloop.test`), `1` demo wallet, `10` ledger transactions backed by `20` balanced `JournalEntry` legs (`10` groups), `1` historical approved withdrawal, `1` seeded referral invite, `11` payout options (including `INR`, `USD`, and `EUR` tiers), and `1` system bootstrap `AuditLog`.
- **Automated Testing (`/test/*.ts`):** All **`61 PASS`** automated assertions (`npm test`, `test:security`, `test:kpi`, `test:hardening`, `test:p0`, `test:replset`) run deterministically against `MongoMemoryServer` / `MongoMemoryReplSet` (`TC-23` External Atlas test remains `NOT_TESTABLE` inside the local/container runner, while `PH-09` verifies `NODE_ENV=production` demo-seeding prevention and `P0-12` verifies non-destructive legacy Atlas migration).

### 1.4 When the Application Uses an External MongoDB Connection
In `/server/db.ts` (`resolveMongoEnvConfig` & `connectDB()`), the server prioritizes canonical `process.env.MONGODB_URI` first and falls back to `process.env.MONGODB_URL` only when `MONGODB_URI` is empty/unset (while flagging `duplicateEnvVarsDetected` when both exist). It attempts an external MongoDB / Atlas connection when:
1. `MONGODB_URI` or `MONGODB_URL` is present and starts with `mongodb://` or `mongodb+srv://`.
2. The URI does **not** contain template/sample placeholders (`<db_password>`, `<password>`, `MY_MONGODB_URI`, `MY_MONGODB_URL`, or `user:password@cluster0`).
3. The external cluster responds within `serverSelectionTimeoutMS: 5000` and `connectTimeoutMS: 5000` (valid credentials + Atlas Network Access IP allowlist permission).

When successful, `mongoose.connect()` receives the trimmed URI unchanged (preserving special/percent-encoded password characters), `dbStatus.mode` becomes `'atlas'` (`connected: true`, `persistent: true`, `dataClassification: 'CONFIGURED_EXTERNAL_DB'`), passwords (including unencoded `@`) are masked in `uriMasked`, and any previously running `MongoMemoryServer` instance is stopped.

### 1.5 What Happens When the External Connection Is Unavailable
- **Non-Production (`NODE_ENV !== 'production'`):** `connectDB()` classifies failures (`MISSING_CONFIG`, `PLACEHOLDER_SECRET`, `INVALID_URI_FORMAT`, `AUTH_FAILED`, `DNS_OR_NETWORK`, `IP_ALLOWLIST_OR_TIMEOUT`), cleans up Mongoose state, starts `MongoMemoryServer` (`mode: 'embedded'`, `connected: true`, `persistent: false`), and keeps diagnostics inspectable via `GET /api/health` and `GET /api/admin/db-status`.
- **Production (`NODE_ENV === 'production'`):** Embedded fallback is **strictly disabled**. If Atlas fails or is unconfigured, `connectDB()` returns `''`, `/api/health` responds with HTTP **`503 degraded`** (`mode: 'atlas'`, `connected: false`, `persistent: false`, `dataClassification: 'ATLAS_CONNECTION_FAILED'`), and `/api/*` fails fast with HTTP `503` (verified by `PH-08`).

### 1.6 Persistence Behavior After Server Restarts
- **Hosted Render + External MongoDB Atlas Mode (Verified Deployed):** **Healthy, `connected=true`, `persistent=true`.** Existing Atlas `SIMULATED_DEMO_DATA` persists normally across deployments and restarts, and `NODE_ENV=production` blocks re-seeding demo records even on empty clusters.
- **Embedded `MongoMemoryServer` Mode (Dev/Test Sandbox Only):** **Data does NOT persist after the server stops or restarts.** Memory-only storage resets on restart and re-seeds demo records when `NODE_ENV !== 'production'` and `User.countDocuments() === 0`.

### 1.7 Current Deployed Environment vs. Future Full VELOOP Production State

| Aspect | Current Render + Atlas Sandbox Deployment (Verified Deployed) | Target VELOOP Production State (**NOT IMPLEMENTED / NOT CONNECTED**) |
| :--- | :--- | :--- |
| **Database Engine** | External **MongoDB Atlas** (`healthy`, `connected=true`, `persistent=true`; embedded `MongoMemoryServer` fallback reserved for local/container dev & test) | Dedicated Production **MongoDB Atlas** Replica Set (M10+ with TLS & VPC peering) |
| **Persistence & Seeding** | **Persistent** across restarts; `NODE_ENV=production` seeding guard active; existing Atlas `SIMULATED_DEMO_DATA` preserved | Persistent replicated SSD storage + automated point-in-time backups; strict production-only data |
| **Data Origin** | **`SIMULATED_DEMO_DATA`** (demo accounts, test wallets, simulated ledger/withdrawals/analytics) | Live VELOOP user, reward, and settlement records (`dataOrigin: 'production'`) — **NOT CONNECTED** |
| **Connection Trigger** | `MONGODB_URI` prioritized via Render environment secrets + IP allowlist | Secret Manager-injected `MONGODB_URI` with private VPC peering |
| **Payout & Partner Feeds** | Simulated withdrawal approval/rejection (`SandboxPaymentProvider`, `SBX-*` refs) and `0 VEs` referral attribution | Live UPI/PayPal payout gateway APIs + Ad Mediation & Game Server webhooks — **NOT IMPLEMENTED / NOT CONNECTED** |

### 1.8 Actual Limitations of the Current Implementation
1. **No Persistence in Local Embedded Fallback Mode:** Local/container dev/test runs without Atlas IP access revert to ephemeral `MongoMemoryServer`.
2. **Standalone `MongoMemoryServer` Non-Atomic Compensating Window:** While replica sets (Atlas & `MongoMemoryReplSet`, verified by `test:replset`) execute true multi-document `ClientSession` transactions via `runInTransaction()`, single-node standalone `MongoMemoryServer` lacks oplog transactions and relies on application-level compensating rollbacks (so an abrupt OS `SIGKILL` mid-flight on a standalone dev node cannot provide native DB rollback).
3. **Application-Enforced Relationships Only:** MongoDB does not enforce relational `FOREIGN KEY` constraints; cross-collection references rely on service-layer checks (`User.referralCode`, `optionId`, `transactionId`, `journalGroupId`).
4. **No Data Migration on `POST /api/admin/db-reconnect`:** Stopping `MongoMemoryServer` on runtime reconnect discards in-memory session records rather than migrating them.
5. **External Atlas Unreachable Inside Isolated Local/Container Test Runner:** Dynamic container outbound IPs fail Atlas Network Access allowlists, keeping `TC-23` `NOT_TESTABLE` inside local container runs even though hosted Render Atlas connectivity is verified `connected=true`, `persistent=true`.
6. **Missing Production Telemetry Collections & Payment Rails:** `SessionLogs`, `TaskEvents`, `FeatureEvents`, `AdRevenue` collections and live payment gateway integrations do not exist yet (**NOT IMPLEMENTED / NOT CONNECTED**), and `AuditLog.referenceId` remains descriptive via `targetType` rather than a strict `referenceType` enum (while `WalletTransaction.referenceType` is now implemented).

---

## 2. MongoDB Collections & Schema Architecture

### 2.1 `users` (`User` Model)
| Field | Type | Constraints & Indexes | Purpose |
| :--- | :--- | :--- | :--- |
| `userId` | `String` | `required`, `unique`, `index` | Canonical application user identifier (`USR-...` / `ADM-...`) |
| `name` | `String` | `required`, `trim: true` | Display name |
| `email` | `String` | `required`, `unique`, `lowercase: true`, `trim: true`, `index` | Normalized primary login email |
| `passwordHash` | `String` | `required` | Bcrypt (cost factor 10) salted password hash |
| `role` | `String` | `enum: ['user', 'admin']`, `default: 'user'`, `index` | Authorization role |
| `accountStatus` | `String` | `enum: ['active', 'suspended', 'locked']`, `default: 'active'` | Account access state (moderated via `PATCH /api/admin/users/:id/status`) |
| `tokenVersion` | `Number` | `required`, `default: 0` | Incremented on logout, password change, or status lock to revoke active JWTs |
| `failedLoginAttempts` / `lockUntil` | `Number` / `Date` | `default: 0` / `default: null` | Brute-force lockout counters (`423` temporary lock after 5 failed passwords) |
| `referralCode` | `String` | `unique`, `sparse`, `uppercase`, `trim`, `index` | Unique shareable referral code (`VEL-...`) |
| `referredByUserId` | `String` | optional, `index` | Referring user's `userId` (`USR-...`) attributed at signup |
| `createdAt` / `updatedAt` | `Date` | Mongoose `timestamps: true` | Record lifecycle timestamps |

### 2.2 `wallets` (`Wallet` Model)
| Field | Type | Constraints & Indexes | Purpose |
| :--- | :--- | :--- | :--- |
| `userId` | `String` | `required`, `unique`, `index` | 1:1 owner link to `users.userId` |
| `ves` | `Number` | `required`, `default: 0`, `min: 0` | Spendable reward currency (redeemable for payouts) |
| `sves` | `Number` | `required`, `default: 0`, `min: 0` | Staked VEs (locked yield tier) |
| `gems` | `Number` | `required`, `default: 0`, `min: 0` | Prestige tier currency |
| `tokens` | `Number` | `required`, `default: 0`, `min: 0` | Platform utility credits |
| `spins` | `Number` | `required`, `default: 0`, `min: 0` | Fortune wheel mini-game turns |
| `lastDailyClaimAt` | `Date` | optional | Atomic compare-and-set daily reward 24h cooldown timestamp |
| `createdAt` / `updatedAt` | `Date` | Mongoose `timestamps: true` | Balance update timestamps |

### 2.3 `wallettransactions` (`WalletTransaction` Model)
| Field | Type | Constraints & Indexes | Purpose |
| :--- | :--- | :--- | :--- |
| `transactionId` | `String` | `required`, `unique`, `index` | Immutable ledger ID (`TXN-...`) |
| `journalGroupId` | `String` | optional, `index` | Foreign link to balanced `journalentries.journalGroupId` pair |
| `userId` | `String` | `required`, `index` | Application-enforced reference to `users.userId` |
| `currency` | `String` | `enum: ['ves', 'sves', 'gems', 'tokens', 'spins']`, `index` | Affected currency |
| `type` | `String` | `enum: ['CREDIT', 'DEBIT']` | Ledger direction |
| `amount` | `Number` | `required`, `min: 0` | Positive magnitude |
| `balanceBefore` | `Number` | `required`, `min: 0` | Pre-mutation balance snapshot |
| `balanceAfter` | `Number` | `required`, `min: 0` | Post-mutation balance snapshot |
| `source` | `String` | `required`, `index` | `REWARD`, `BONUS`, `REFERRAL`, `DAILY_REWARD`, `AD_REWARD`, `GAME_REWARD`, `ADMIN_CREDIT`, `WITHDRAWAL`, `ADMIN_DEBIT`, `CORRECTION`, `REFUND` |
| `referenceId` / `referenceType` | `String` | optional | Links to `withdrawalId`, `LEGACY_BACKFILL`, or event source discriminator |
| `status` | `String` | `enum: ['COMPLETED', 'PENDING', 'FAILED', 'REVERSED']`, `index` | Ledger state |
| `description` | `String` | `required` | Human-readable ledger note |
| `metadata` | `Mixed` | default `{}` | Structured context payload |
| **Compound Index** | `{ userId: 1, createdAt: -1 }` | Query optimization | Fast user ledger timeline retrieval |

### 2.4 `withdrawals` (`Withdrawal` Model)
| Field | Type | Constraints & Indexes | Purpose |
| :--- | :--- | :--- | :--- |
| `withdrawalId` | `String` | `required`, `unique`, `index` | Public withdrawal reference (`WTH-...`) |
| `userId` | `String` | `required`, `index` | Requesting user |
| `method` | `String` | `required` | Payout rail (`UPI`, `PayPal`, `Amazon Gift Cards`, `Google Play Gift Cards`) |
| `optionId` | `String` | `required` | Reference to `payoutoptions.optionId` |
| `currency` | `String` | `default: 'ves'` | Debited wallet currency |
| `payoutCurrency` | `String` | `enum: ['INR', 'USD', 'EUR']`, `required`, `default: 'USD'` | Snapshotted fiat payout currency (`INR` / `USD` / `EUR`) |
| `currencyAmount` | `Number` | `required`, `min: 1` | VEs deducted/reserved |
| `payoutAmount` | `Number` | `required`, `min: 0` | Simulated voucher face value |
| `payoutDetails` | `Mixed` | `required` | Recipient VPA/email payload (object or normalized string wrapper) |
| `status` | `String` | `enum: ['PENDING', 'PROCESSING', 'APPROVED', 'REJECTED', 'CANCELLED']`, `index` | Workflow state |
| `transactionId` | `String` | `required` | Reservation debit `WalletTransaction.transactionId` |
| `idempotencyKey` | `String` | `index`, partial unique `{userId:1, idempotencyKey:1}` | Duplicate submission protection |
| `providerMode` / `providerReferenceId` | `String` | `enum: ['SANDBOX_SIMULATED']` / optional | Sandbox settlement marker (`SBX-*`) |
| `rejectionReason` / `reviewNote` | `String` | optional | Compliance decision record |
| `requestedAt` / `processedAt` | `Date` | timestamps | SLA & turnaround metrics |
| **Compound Index** | `{ userId: 1, requestedAt: -1 }` | Query optimization | Fast withdrawal history listing |

### 2.5 `journalentries`, `idempotencylocks`, `payoutoptions`, `auditlogs`, and `referrals`
- **`journalentries` (`JournalEntry`):** Double-entry accounting ledger (`entryId` unique, `journalGroupId` indexed, `accountId`, `accountType`: `USER_WALLET | PLATFORM_ISSUANCE | PLATFORM_ESCROW | PLATFORM_TREASURY | PLATFORM_GAME_POOL`, `side`: `DEBIT | CREDIT`, `currency`, `amount`, `source`, `transactionId`). Every journal group balances `SUM(DEBIT) === SUM(CREDIT)` per currency.
- **`idempotencylocks` (`IdempotencyLock`):** Lightweight lock collection (`{ userId, idempotencyKey }` unique, `withdrawalId`, `status`: `IN_PROGRESS | COMPLETED`) serializing concurrent duplicate withdrawal requests in standalone mode prior to any wallet debit (`P0-09`), complementing replica-set tx abort/replay (`RS-03`).
- **`payoutoptions` (`PayoutOption`):** Unique `optionId`, indexed `methodId`, `type`, `active`. Defines simulated voucher face value, `payoutValue`, `currency` (`INR`/`USD`/`EUR`), `requiredAmount` (VEs), and `eligibility` (`minLevel`, `country`).
- **`auditlogs` (`AuditLog`):** Immutable `actorId`, `action`, `targetUserId`, `targetType`, `referenceId`, `metadata`, `createdAt` (`updatedAt: false`), including `WITHDRAWAL_IDEMPOTENCY_REPLAY`, `ADMIN_USER_STATUS_UPDATED`, `LEGACY_ATLAS_MIGRATION_COMPLETED`, and `REFERRAL_*` events.
- **`referrals` (`Referral`):** Tracks `referralId` (unique), `referrerUserId`, `referralCode`, `refereeEmail`, `refereeUserId` (partial unique), `status` (`INVITED`, `REGISTERED`, `REWARD_PENDING_RULE`, `BLOCKED`, `EXPIRED`), `rewardAmountVes` (`0`), and `rewardRuleStatus` (`PENDING_BUSINESS_RULE`).

### 2.6 Non-Destructive Legacy Atlas Migration Utility (`/server/scripts/migrateLegacyAtlas.ts`)
Pre-existing Atlas records created prior to double-entry `JournalEntry` or security defaults (`tokenVersion`, `failedLoginAttempts`, `referralCode`, `lastDailyClaimAt`) must follow a strict **5-step gated workflow** using `npm run migrate:atlas` (`P0-12` `PASS`):
1. **Step 1 — Mandatory Atlas Snapshot / Backup:** Capture and verify a MongoDB Atlas manual snapshot (or automated PITR restore point) before executing any write operation against an external database.
2. **Step 2 — Mentor / Stakeholder Approval:** Obtain explicit sign-off on the target database URI, maintenance window, and duplicate-resolution policy prior to leaving read-only dry-run mode.
3. **Step 3 — Read-Only Dry-Run (`npm run migrate:atlas`):** Default mode performs **zero writes**; scans `User`, `Wallet`, `WalletTransaction`, `JournalEntry`, and `Withdrawal`, reports canonical email/referral/idempotency conflicts, missing user defaults, un-journaled transactions, and `walletToLedgerDiscrepanciesBefore`.
4. **Step 4 — Explicit Apply Confirmation (`npm run migrate:atlas -- --apply --confirm-atlas-migration`):** Refuses apply without `--confirm-atlas-migration`, halts before any mutations if uniqueness conflicts exist, preserves existing `passwordHash` and `Wallet` balances untouched, backfills missing security defaults/`referralCode`/`lastDailyClaimAt`, posts balanced 2-leg `JournalEntry` pairs (`referenceType: 'LEGACY_BACKFILL'`) for legacy un-journaled transactions, synchronizes all 9 collection indexes, and logs `LEGACY_ATLAS_MIGRATION_COMPLETED` in `AuditLog`.
5. **Step 5 — Post-Migration Verification & Rollback Limitations:** Confirm `GET /api/health` (`connected: true`, `persistent: true`), `GET /api/admin/user-conflicts` (`0` duplicates), `KPI-30 = 100%`, `KPI-31 = 0` drift, and inspect `LEGACY_ATLAS_MIGRATION_COMPLETED` in `AuditLog`. **Rollback limitation:** `migrateLegacyAtlas.ts` performs non-destructive additive backfills rather than an automatic down-migration; if a pre-apply issue requires reverting backfilled journal/index additions, restore from the **Step 1 Atlas snapshot** (whereas replica-set runtime transactions via `runInTransaction()` abort atomically per operation, and standalone `MongoMemoryServer` relies on best-effort compensating rollbacks).

---

## 3. Conflicting User Records & Master User Dataset Strategy (Evaluation Point 5)

### 3.1 How Duplicate & Conflicting Records Occur in Production Imports
In the current sandbox (`User` schema), `userId` and `email` both have unique indexes (`lowercase: true`, `trim: true`), resulting in **0 duplicates** in local testing (verified live via `GET /api/admin/user-conflicts`). However, when ingesting historical or multi-system VELOOP production exports, conflicts can arise from:
1. **Case & Whitespace Variance / Email Aliasing**: Legacy exports containing `User@Domain.com` vs `user@domain.com`, or `+alias` variations.
2. **Multi-ID Mapping**: A single human email or phone number associated with multiple legacy `userId` keys across old mobile/web databases.
3. **Conflicting Profile Attributes**: Differing `name`, `accountStatus` (`active` vs `suspended`), or `role` across CRM, Auth0/Firebase, and Rewards DB snapshots.
4. **Orphaned Child Records**: `wallets`, `wallettransactions`, or `withdrawals` referencing a legacy `userId` that was merged or missing in `users`.

### 3.2 Master User Dataset Schema (Target Production Standard)
To unify records safely without data loss, the **Master User Record** (`master_users` / extended `users`) must standardize:
- **`masterUserId` (PK)**: Immutable UUIDv4/ULID generated at canonical creation.
- **`canonicalEmail` (Unique Key)**: Lowercase, trimmed RFC-5322 normalized email.
- **`sourceSystemIds`**: Map of origin IDs (`{ veloopAppId, authProviderSub, legacyWalletUserId }`).
- **`authoritativeSource`**: Enum recording which source verified the record (`AUTH_PROVIDER` / `REWARDS_CORE` / `CRM_MANUAL`).
- **`reconciliationStatus`**: `VERIFIED` | `CONFLICT_PENDING_REVIEW` | `MERGED_ALIAS`.
- **`dataOrigin`**: `'production'` | `'simulated'` (strictly preventing simulated records from entering production KPIs).

### 3.3 Unique User Identification Rules
1. **Primary Match Key**: Exact normalized `canonicalEmail` (trimmed, lowercase).
2. **Secondary Match Key**: Verified external auth subject (`authProviderSub`) or verified mobile number (E.164 format, once captured in production).
3. **Rule of Non-Overwrite**: Never merge two records automatically if they possess non-zero `ves`/`sves` wallet balances or `PENDING` withdrawals — flag both as `CONFLICT_PENDING_REVIEW` for finance/admin review.

### 3.4 Conflict Review & Resolution Policy
1. **Detection (`GET /api/admin/user-conflicts`)**: Non-destructive scanner flags duplicate normalized emails, missing wallets, and orphan wallets without deleting or overwriting any document.
2. **Quarantine Staging**: Incoming records matching an existing email with a different `userId` are staged in a `user_reconciliation_queue` collection instead of overwriting `users`.
3. **Manual Admin Adjudication**: An administrator reviews ledger balances, active withdrawals, and `lastLoginAt`, selects the surviving record, archives the alias mapping into `AuditLog`, and transfers balances via explicit `CORRECTION` ledger entries (preserving 100% double-entry auditability).
4. **Authoritative Source Designation (Requires VELOOP Confirmation)**: Pending VELOOP engineering confirmation, the **Production Auth Identity Store (SSO/JWT Provider)** should be treated as authoritative for `email`, `accountStatus`, and `role`, while the **Rewards Ledger Core (`wallets` + `wallettransactions`)** is strictly authoritative for all financial/currency balances.
