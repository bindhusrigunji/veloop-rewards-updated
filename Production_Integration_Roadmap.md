# VELoop Rewards – Production Integration Roadmap

> **Readiness Disclaimer:** On hosted Render (`https://veloop-rewards-fpii.onrender.com/`, repo `https://github.com/bindhusrigunji/veloop-rewards-updated`), `GET /api/health` (`2026-11-28T14:25:50Z`) verifies **MongoDB Atlas** (`HTTP 200 healthy`, `connected: true`, `persistent: true`, `supportsTransactions: true`) with **`SIMULATED_DEMO_DATA`** preserved and the **`NODE_ENV=production` automatic demo-seeding guard** active; automated backend suites verify **`61 PASS · 0 FAIL · 1 NOT_TESTABLE`** (`TC-23` inside container). Payments run solely via **`SandboxPaymentProvider` (`SIMULATED DEMO`)**, mobile responsive UI stays **`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION`**, Admin UI walkthrough stays **`WAITING FOR AUTHORIZED MENTOR ACCOUNT`**, and real payment gateways plus production feeds remain **`NOT IMPLEMENTED`**.

---

## Environment Comparison

| Capability | Verified Current State (`SIMULATED_DEMO_DATA`) | Target Live VELOOP Production State (**NOT IMPLEMENTED / NOT CONNECTED**) |
| :--- | :--- | :--- |
| **Database** | Hosted Render connected to MongoDB Atlas (`healthy`, `connected: true`, `persistent: true`, `NODE_ENV=production` demo-seeding guard active); local container fallback uses `MongoMemoryServer` (`persistent: false`) with `MONGODB_URI` priority & credential masking | Dedicated Managed **MongoDB Atlas** Production Cluster (M10+ with VPC peering, TLS, PITR backups, and isolated production dataset) — *NOT IMPLEMENTED / NOT CONNECTED* |
| **Data Origin** | Preserved `SIMULATED_DEMO_DATA` demo users (`demo@veloop.test`) & **`61 PASS`** automated checks (`TC-01`–`TC-23`, `WS-01`–`WS-07`, `KPI-TEST-01`–`07`, `PH-01`–`09`, `P0-01`–`12`, `RS-01`–`04`) | Authenticated VELOOP user base + live partner reward streams tagged with `dataOrigin: 'production'` — *NOT IMPLEMENTED / NOT CONNECTED* |
| **Payout Rails** | Simulated status transitions (`PENDING -> APPROVED / REJECTED`), `Withdrawal.payoutCurrency` snapshot (`INR`/`USD`/`EUR`), partial unique `{userId, idempotencyKey}` + `IdempotencyLock`, `WITHDRAWAL_IDEMPOTENCY_REPLAY` audit logging, and `SandboxPaymentProvider` (`SBX-*` refs) | Live IMPS/UPI (RazorpayX/Cashfree), PayPal Payouts API, Gift Voucher APIs, signed settlement/reversal webhooks, async reconciliation & DLQ — *NOT IMPLEMENTED / NOT CONNECTED* |
| **Referrals & Fraud Controls** | `Referral` schema, `User.referralCode`/`referredByUserId`, invite & signup attribution, self-referral/duplicate locks (`TC-19` `PASS`), `rewardAmountVes: 0` pending rules | Business-rule reward payouts + **Proposed / Optional** device fingerprinting (requires VELOOP privacy/legal approval and retention rules) — *NOT IMPLEMENTED / NOT CONNECTED* |
| **Conflict & Health Endpoints** | Existing in repo: `GET /api/admin/user-conflicts`, `GET /api/admin/referrals`, `GET /api/admin/analytics`, `GET /api/health` (with live ping latency & Atlas diagnostics) | Extended pre-ingestion reconciliation against staged production exports (`user_reconciliation_queue`) and production monitoring alerts — *NOT IMPLEMENTED / NOT CONNECTED* |

---

## Phased Implementation Plan

### Phase 1: Production Data Sources & Database Connection (`Planned / Not Yet Implemented`)

- **Dependencies:** VELOOP Cloud/Atlas account provisioning, secret-manager access, architecture sign-off on authoritative upstream systems.
- **Responsible Owner Roles:** `DevOps / Cloud Infrastructure Lead`, `Backend Engineering Lead`, `Security / AppSec Lead`.
- **Implementation Tasks:**
  1. **Provision Dedicated Production MongoDB Atlas Cluster (`Planned / Not Yet Implemented`):**
     - Provision a production replica set (M10+ isolated from staging and sandbox), enable automated continuous/point-in-time backups, and enforce VPC Peering / private endpoint IP allowlisting (never `0.0.0.0/0` in production).
     - Inject `MONGODB_URI`, `JWT_SECRET`, and `NODE_ENV=production` strictly via Cloud Secret Manager (zero `.env` secrets committed to Git).
  2. **Map External Production Data Feeds (`Planned / Not Yet Implemented`):**
     - Establish contracts, schemas, and S2S credentials for authoritative sources:
       - **User Identity:** VELOOP Core Auth / SSO Provider
       - **Ad Rewards:** Ad Mediation S2S Postback Webhooks
       - **Games/Wheel:** Game Server Event Bus
       - **Payout Settlements:** Payment Gateway Settlement & Reversal Webhooks
- **Measurable Acceptance Criteria:**
  - **Dedicated Production Atlas Criterion:** Render demo Atlas connectivity is already verified (`connected: true`, `persistent: true`); dedicated production M10+ Atlas with VPC peering must likewise pass isolated CI/CD connectivity checks so `TC-23` executes without container IP restrictions (`NOT_TESTABLE` locally).
  - Zero credentials present in source repository or client bundle; 100% of secrets loaded via secret manager.
  - Written API/webhook payload specifications signed off for all 4 external data feeds.

---

### Phase 2: Data Ingestion, Validation & Cleaning (`Planned / Not Yet Implemented`)

- **Dependencies:** Phase 1 staging Atlas cluster and sample exported data extracts; stakeholder confirmation on FX valuation and opening balance cutover rules.
- **Responsible Owner Roles:** `Data Engineering Lead`, `Backend Engineering Lead`, `Finance / Operations Lead`.
- **Implementation Tasks:**
  1. **Schema Pre-Flight Upgrades:**
     - **Already Implemented in Sandbox:** Balanced `JournalEntry` + `WalletTransaction.journalGroupId` + `WalletTransaction.referenceType`, `IdempotencyLock`, `Withdrawal.payoutCurrency` (`'INR' | 'USD' | 'EUR'`), `Withdrawal.providerMode`, `Withdrawal.providerReferenceId`, `Referral` model, `User.referralCode`, `User.referredByUserId`, `User.tokenVersion`, and non-destructive `npm run migrate:atlas` (`P0-12`).
     - **Remaining Planned Upgrades (`Not Yet Implemented`):** Add `dataOrigin: 'production' | 'simulated'` discriminator across all core collections and `Withdrawal.gatewayTransactionRef`.
  2. **Separate Reward vs. Payout Currency Validation Rules (`Planned / Not Yet Implemented`):**
     - **Reward / Virtual Currencies (`'ves'`, `'sves'`, `'gems'`, `'tokens'`, `'spins'`):** Validate strict enum membership on `Wallet` balances and `WalletTransaction.currency`, enforce positive, finite mutation amounts (`amount > 0`) within approved VELOOP currency precision/scale rules, ensure `balanceAfter >= 0`, and restrict payout redemptions strictly to `'ves'`.
     - **Payout / Fiat Currencies (`'INR'`, `'USD'`, `'EUR'`):** Validate strict ISO-417 enum membership on `PayoutOption.currency` and `Withdrawal.payoutCurrency`, enforce positive, finite fiat amounts (`payoutAmount > 0`) within approved currency scale rules, verify active payout tier mapping at request time, and keep fiat payout obligations decoupled from wallet debit currency (`Withdrawal.currency === 'ves'`).
     - Apply canonical email normalization (`trim().toLowerCase()`) and reject malformed identifiers into an ingestion quarantine log.
  3. **Complete Wallet-to-Ledger Reconciliation (`Planned / Not Yet Implemented`):**
     - Verify historical balance integrity using the full accounting identity rather than assuming `Credits - Debits` alone equals the current balance:
       `Wallet[c] === OpeningBalance[c] + SUM(VerifiedCredits[c]) - SUM(VerifiedDebits[c]) + NET(ApprovedAdjustments[c])`
     - `OpeningBalance[c]` captures any verified legacy migration/cutover baseline (`0` for accounts created natively under full ledger tracking); `VerifiedCredits[c]` and `VerifiedDebits[c]` cover `COMPLETED` standard reward/withdrawal rows; `NET(ApprovedAdjustments[c])` represents signed approved adjustments—where approved `ADMIN_CREDIT` and upward `CORRECTION` entries are positive (`+`) and approved `ADMIN_DEBIT` and downward `CORRECTION` entries are negative (`-`), all supported by `AuditLog` approval records.
- **Measurable Acceptance Criteria:**
  - `100%` of ingested transactions pass separate reward-currency vs. payout-currency schema validation rules; invalid rows are quarantined without halting batch ingestion.
  - `100%` of `WalletTransaction` rows satisfy `balanceAfter === balanceBefore +/- amount` (`KPI-30 = 100.0%`).
  - `0` unresolved balance variances between `Wallet[c]` and `OpeningBalance[c] + SUM(VerifiedCredits[c]) - SUM(VerifiedDebits[c]) + NET(ApprovedAdjustments[c])` prior to production cutover.

---

### Phase 3: User Identity Reconciliation (`Partially Implemented in Sandbox; Export Queue Planned / Not Yet Implemented`)

- **Dependencies:** Phase 1 Auth/SSO identity export access; Phase 2 staging validation pipeline; stakeholder sign-off on authoritative-source precedence.
- **Responsible Owner Roles:** `Data Engineering Lead`, `Product / Operations Admin Lead`, `Security / Legal & Privacy Lead`.
- **Implementation Tasks:**
  1. **Run Existing Conflict Scanner + Build Staged Export Queue:**
     - **Existing in Current Codebase:** `GET /api/admin/user-conflicts` already exists in `server/routes/adminRoutes.ts` to scan live `User` and `Wallet` collections for canonical email duplicates, non-admin users missing wallets, and orphan wallets.
     - **Required Future Capability (`Planned / Not Yet Implemented`):** Build a staged import scanner and persistent `user_reconciliation_queue` workflow to cross-check external VELOOP Auth/SSO exports against existing MongoDB records prior to production merge.
  2. **Quarantine & Authoritative-Source Reconciliation (`Planned / Not Yet Implemented`):**
     - Quarantine conflicting `email <-> userId` mappings into `user_reconciliation_queue` — **never automatically delete or overwrite accounts with non-zero balances or historical withdrawals**.
     - Apply VELOOP-confirmed precedence rules (e.g., `Auth Provider` authoritative for identity/`accountStatus`; `Rewards Core` authoritative for verified wallet balances) only after signed admin review logged in `AuditLog`.
  3. **Proposed Fraud-Prevention Option — Device Fingerprinting (`Proposed / Not Yet Implemented`):**
     - Any future addition of device fingerprinting for duplicate-account or referral-abuse detection is strictly a **proposed option** and **must not** be implemented until VELOOP Privacy/Legal completes: (a) formal privacy/legal approval (GDPR/DPDP compliance), (b) documented fraud-prevention purpose specification, (c) strict role-based access restrictions and cryptographic signal hashing, and (d) explicit data-retention and deletion schedules.
- **Measurable Acceptance Criteria:**
  - `0` unresolved duplicate canonical emails (`duplicateEmailsCount === 0`) and `0` orphan wallets (`orphanWalletsCount === 0`) before go-live.
  - `100%` of manual identity merges/resolutions carry an `AuditLog` entry with admin actor ID and reason.
  - Written VELOOP legal/privacy sign-off obtained before any device-signal collection is enabled (or explicitly excluded from Phase 3 scope if deferred).

---

### Phase 4: Analytics, KPIs & Dashboard Integration (`Planned / Not Yet Implemented` for Live Production Feeds)

- **Dependencies:** Phases 2–3 reconciled production data; stakeholder business confirmation on the 12 KPIs marked `Needs Business Confirmation` in `KPI_Validation_Report.md`; event-tracking SDK/backend instrumentation.
- **Responsible Owner Roles:** `Analytics Engineering Lead`, `Backend Engineering Lead`, `Product Owner`.
- **Implementation Tasks:**
  1. **Strict Production Data Isolation (`Planned / Not Yet Implemented`):**
     - Update analytics queries (`GET /api/admin/analytics`, currently hardcoded to `SIMULATED_DEMO_DATA` when `productionDataConnected === false`) to enforce explicit `dataOrigin: 'production'` filtering in production dashboards so simulated/QA records can never mix with live VELOOP KPIs.
  2. **Unlock the 6 Remaining `Not Testable` KPIs (`KPI-45` & `KPI-34` Now Implemented in Sandbox):**
     - `KPI-45`: **Referral Invite-to-Signup Conversion Rate (%)** — *Implemented in sandbox via `Referral` model (`TC-19` `PASS`); automated VEs payout rules still pending VELOOP sign-off.*
     - `KPI-34`: **Duplicate Idempotency Prevention Count** — *Implemented in sandbox via `AuditLog` (`action: 'WITHDRAWAL_IDEMPOTENCY_REPLAY'`) and surfaced in `kpis.duplicateIdempotencyBlockedCount` (`PH-04` `PASS`).*
     - `KPI-06`: **Daily Active Users (DAU)** *(requires `SessionLogs` / `lastLoginAt`)*
     - `KPI-07`: **Monthly Active Users (MAU)** *(requires `SessionLogs`)*
     - `KPI-08`: **DAU / MAU Stickiness Ratio** *(derived from `KPI-06` and `KPI-07`)*
     - `KPI-10`: **User Retention Rate (Day-7 / Day-30)** *(requires `SessionLogs` / `ActivityLogs` + `User.createdAt`)*
     - `KPI-27`: **Ad-Watch eCPM / Ad Revenue Yield** *(requires external `AdRevenue` / ad-mediation feed)*
     - `KPI-46`: **Referred User LTV vs Organic LTV** *(`User.referredByUserId` is now implemented; downstream `AdRevenue` / gross LTV telemetry remains missing)*
     - *(Also instrument `TaskEvents` and `FeatureEvents` per `Analytics_Specification.md` Section 5 for task completion/abandonment and feature adoption.)*
  3. **Materialized Daily KPI Snapshots (`Planned / Not Yet Implemented`):**
     - Configure scheduled nightly rollups (`DailyEngagementRollup` / materialized KPI views) separated strictly by `dataOrigin` and stakeholder-confirmed timezone (`UTC` vs `IST`).
- **Measurable Acceptance Criteria:**
  - `0` cross-contamination between `simulated` and `production` rows in staging/production analytics API responses.
  - All 12 `Needs Business Confirmation` KPIs have written formula sign-off from VELOOP stakeholders.
  - The 6 remaining Not-Testable KPIs (`KPI-06`, `KPI-07`, `KPI-08`, `KPI-10`, `KPI-27`, `KPI-46`) emit verified non-fabricated outputs in staging when fed external/session telemetry, and `GET /api/admin/analytics` dashboard queries complete in `< 500ms` under staging load.

---

### Phase 5: Security, Access Control, Testing, Backup Verification & Deployment (`Planned / Not Yet Implemented`)

- **Dependencies:** Phases 1–4 complete in staging; penetration/security review; DR backup cluster available.
- **Responsible Owner Roles:** `Security / AppSec Lead`, `QA / Test Engineering Lead`, `DevOps / Release Engineering Lead`.
- **Implementation Tasks:**
  1. **Security Hardening (`Origin CORS, JWT Revocation, Lockout & CSV Guards Implemented; Enterprise Auth/WAF Planned`):**
     - *Already Implemented in Sandbox:* Strict `JWT_SECRET` production requirement with ephemeral `randomBytes(32)` fallback in dev/test, `tokenVersion` immediate JWT revocation, failed-login temporary lockout (`423`), strong password validation, origin-checked CORS (`CORS_ORIGIN` / `APP_URL`), `trust proxy` IP normalization, strict string/object input checks blocking `$`-prefixed operators (`PH-07`), expanded route rate limiting (`P0-08`), production demo-login & bundle removal (`P0-06`), and CSV formula sanitization (`/src/utils/csvExport.ts`).
     - *Remaining Enterprise Upgrades (`Planned / Not Yet Implemented`):* Refresh-token rotation, Redis-backed distributed rate limiting across multiple instances, HMAC signature verification on inbound ad-mediation and payout-gateway webhooks, payment reconciliation workers/DLQ, and admin MFA/VPN allowlists.
  2. **Verification & Backup Restoration Testing (`Planned / Not Yet Implemented`):**
     - **Future Staging Verification Target:** Execute the full 23-case automated test suite against Staging Atlas (advancing `TC-23` inside CI runners alongside `61 PASS` verified backend/replica-set suites) plus end-to-end payment sandbox webhook tests.
     - Perform a documented **Backup Restoration Drill**: restore an encrypted Atlas point-in-time snapshot into an isolated recovery cluster, verify `WalletTransaction` checksum parity (`KPI-30 = 100%`) and wallet reconciliation parity, and record measured RPO/RTO against target SLA.
  3. **Zero-Downtime Deployment & Rollback Procedures (`Planned / Not Yet Implemented`):**
     - Execute blue/green deployment gated by `/api/health` readiness probes (which already exist in `server/app.ts`) and post-deploy smoke checks. Run `npm run migrate:atlas` in read-only dry-run mode prior to schema index updates.
     - Maintain a tested **Rollback Procedure**: ensure all Phase 2 schema additions remain backward-compatible during rollout, document explicit abort triggers (error rate `> 1%`, ledger invariant failure, or payout queue failure), and retain instant blue/green DNS/load-balancer switchback + payout-freeze kill switch without destructive DB down-migrations.
- **Measurable Acceptance Criteria:**
  - **Future CI/CD & Production Staging Criterion:** Advance beyond the current local/container test baseline (**`61 PASS · 0 FAIL · 1 NOT_TESTABLE`** across 6 suites, where `TC-19`, `test:p0`, and `test:replset` already pass and `TC-23` is verified externally on Render + Atlas) by executing all suites end-to-end inside an IP-allowlisted staging runner against dedicated staging Atlas (`0` skipped).
  - Backup restoration test succeeds with `0` corrupted/missing ledger rows and measured RPO/RTO within VELOOP SLA targets.
  - Rollback drill completes successfully in staging within `< 10 minutes` without data loss.
  - External security scan reports `0` Critical/High vulnerabilities before production cutover.

---

### Phase 6: Monitoring, Incident Escalation & Ongoing Maintenance (`Planned / Not Yet Implemented`)

- **Dependencies:** Phase 5 production deployment and observability stack (metrics, log aggregation, paging/alerting).
- **Responsible Owner Roles:** `SRE / Platform Operations Lead`, `Backend Engineering Lead`, `Operations / Finance On-Call Lead`.
- **Implementation Tasks:**
  1. **Post-Deployment Monitoring & Ledger Anomaly Alerts (`Planned / Not Yet Implemented`):**
     - Automated continuous monitors checking: (a) `WalletTransaction` & `JournalEntry` arithmetic invariant (`balanceAfter === balanceBefore +/- amount`, balanced debits/credits), (b) `Withdrawal` SLA breaches (`status === 'PENDING'` past stakeholder SLA, e.g., `> 24h`), (c) sudden spikes in failed webhooks or API `5xx` error rates, and (d) scheduled post-deployment synthetic health checks (`/api/health` + read-only KPI sanity checks).
  2. **Production Incident Escalation Workflow (`Planned / Not Yet Implemented`):**
     - **Severity 1 (Critical — Ledger mismatch, unauthorized admin access, or payout rail misrouting):** Immediate automated/on-call payout-queue freeze, page `SRE Lead` + `Backend Engineering Lead` + `Security Lead` within `< 15 minutes`, preserve audit logs, initiate rollback or containment.
     - **Severity 2 (High — Ad webhook DLQ backlog or delayed gateway settlements):** Page `Backend On-Call` + `Operations Lead` within `< 1 hour`, replay dead-letter queue after root-cause fix.
     - **Severity 3 (Medium — Non-blocking dashboard latency or slow queries):** Triage next business day via engineering backlog with root-cause tracking.
  3. **Infrastructure & Cost Maintenance (`Planned / Not Yet Implemented`):**
     - Monitor Atlas index hit ratios (`> 99%`), slow query profiler (`> 100ms`), dead-letter queues for failed external webhooks, and quarterly backup-restore + key-rotation drills.
- **Measurable Acceptance Criteria:**
  - Synthetic `/api/health` + ledger-invariant alerts trigger end-to-end test notifications within `< 2 minutes` of simulated fault injection.
  - P1/P2 escalation runbooks and payout kill-switch tested in staging tabletop exercise.
  - P95 API response latency `< 300ms` and DLQ unprocessed age `< 1 hour` during post-deployment hypercare window.

---

### Final Readiness & Capability Classification Matrix

| Capability / Component | Audit Classification | Exact Boundary & Evidence |
| :--- | :---: | :--- |
| **Core Express API, 9 Mongoose Models & RBAC Auth** | **`IMPLEMENTED AND VERIFIED`** | Multi-currency `Wallet`, `WalletTransaction`, balanced `JournalEntry`, `runInTransaction()`, JWT `tokenVersion` revocation, `423` lockout, `requireAdmin`, `rateLimiter`, NoSQL/CSV guards, `encodeURIComponent`, inline UI retry/error boundaries, `migrate:atlas`, and `/api/health`. |
| **Client Production Demo-Login Exclusion (`P0-06`)** | **`IMPLEMENTED AND VERIFIED`** | `/vite.config.ts` forces production dead-code elimination on `npm run build`; `POST /api/auth/demo-login` stays disabled in `NODE_ENV=production` & `ALLOW_DEMO_LOGIN=false`. |
| **Render Restart Parity & Mobile Responsive UI (`375px`)** | **`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION`** | Render `/api/health` returns `HTTP 200 healthy` (`connected=true`, `supportsTransactions=true`); responsive Tailwind grids & mobile drawer exist in `Navbar.tsx`; manual mobile check & post-push Render restart parity run remain manual (`WAITING FOR AUTHORIZED MENTOR ACCOUNT` for Admin UI walkthrough; container E2E `NOT TESTABLE`). |
| **Wallet Rewards, Daily Claim, Wheel, Analytics & Sandbox Payouts** | **`SIMULATED DEMO`** | Seeded demo accounts/ledgers (`SIMULATED_DEMO_DATA`), randomized wheel rewards, `SandboxPaymentProvider` (`SBX-*` refs), and `28 Validated` KPIs over demo data (`productionDataConnected: false`) transfer zero real money. |
| **Referral Reward Payouts, `12` Business KPIs & Conflict Precedence** | **`NEEDS BUSINESS CONFIRMATION`** | Referral attribution & anti-abuse locks run at `0 VEs` (`PENDING_BUSINESS_RULE`); requires VELOOP sign-off on `12` KPI definitions (`KPI-02, 05, 09, 16, 17, 20, 21, 26, 32, 39, 40, 41`), UTC vs. IST cutoff, FX rates, referral payout rules, migration apply approval, and legal privacy approval for any device fingerprinting. |
| **Live Payment Rails, Settlement/DLQ & Production Event Telemetry** | **`NOT IMPLEMENTED`** | No RazorpayX, Cashfree, PayPal Payouts, or gift-voucher provider credentials, signed settlement/reversal webhooks, async DLQ workers, `SessionLogs`/`AdRevenue`/`TaskEvents`/`FeatureEvents` pipelines, `dataOrigin` partitioning, or Redis distributed rate limiting exist (`6` external KPIs `NOT TESTABLE`). |

### Mentor Submission Checklist

- [x] Core user flows (registration, login, wallet, daily claim, Fortune Wheel, payouts, transactions, withdrawals, API docs) implemented and functional in sandbox mode (`61 PASS · 0 FAIL · 1 NOT_TESTABLE`).
- [x] Double-entry `JournalEntry` accounting, `ClientSession` replica-set transactions, standalone `IdempotencyLock`, and withdrawal state-machine rollback parity implemented.
- [x] Production `dist/` bundle stripped of dev demo credentials and `/auth/demo-login`; `NODE_ENV=production` auto-seeding guard active on Atlas.
- [x] Hosted Render deployment + MongoDB Atlas persistence verified healthy (`2026-11-28T14:25:50Z`, `SIMULATED_DEMO_DATA` preserved, `productionDataConnected: false`).
- [x] Responsive UI layouts & mobile drawer implemented (`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION` on mobile `375px` viewport).
- [x] Baseline docs + final `FINAL_*.md` deliverables synchronized (`README.md` §4).
- [ ] **Manual Admin UI Browser Verification:** **`WAITING FOR AUTHORIZED MENTOR ACCOUNT`** — requires mentor-supplied authorized admin test credentials (no admin account was created or promoted).
- [ ] **Remote GitHub Sync & Migration Apply Approval:** Release pending mentor review before committing/pushing updated local files and running `npm run migrate:atlas -- --apply --confirm-atlas-migration` after an Atlas backup.

### Company-Side Dependencies (Required for Live Production Cutover)

1. **Authorized Test & Role Accounts:** Company/mentor-issued admin test credentials (`WAITING FOR AUTHORIZED MENTOR ACCOUNT`) and Core Auth / SSO integration specification.
2. **Written Business Rule Sign-Offs (`NEEDS BUSINESS CONFIRMATION`):**
   - `12` KPI formulas (`KPI-02, 05, 09, 16, 17, 20, 21, 26, 32, 39, 40, 41`), canonical daily timezone (`UTC` vs `IST`), and multi-currency USD FX conversion rates.
   - Referral reward VEs amounts, eligibility triggers, and clawback windows (`rewardRuleStatus: 'PENDING_BUSINESS_RULE'`).
   - Authoritative source precedence for identity conflicts (`Auth Provider` vs. `Rewards Core`) and legal/privacy sign-off prior to any device fingerprinting.
3. **External Credentials & Production Telemetry (`NOT IMPLEMENTED`):**
   - Live payment gateway merchant keys & HMAC webhook secrets (RazorpayX/Cashfree IMPS/UPI, PayPal Payouts, voucher APIs).
   - Ad Mediation S2S `AdRevenue` postback feeds and `SessionLogs` / `TaskEvents` / `FeatureEvents` pipelines.
   - Dedicated production MongoDB Atlas M10+ cluster (VPC peering + PITR backups), CI/CD static IP allowlist (`TC-23`), and Redis cluster for distributed rate limiting.
