# VELOOP Rewards — Final Production Integration Roadmap

**GitHub Repository:** [`https://github.com/bindhusrigunji/veloop-rewards-updated`](https://github.com/bindhusrigunji/veloop-rewards-updated) (`main`, remote HEAD `3a83926`)  
**Live Render Deployment:** [`https://veloop-rewards-fpii.onrender.com/`](https://veloop-rewards-fpii.onrender.com/) (`GET /api/health` verified `2026-11-28T14:25:50Z`: `HTTP 200 healthy`, MongoDB Atlas `connected: true`, `persistent: true`, `supportsTransactions: true`)  
**Current Baseline:** **`SIMULATED DEMO`** (`61 PASS · 0 FAIL · 1 NOT_TESTABLE [TC-23]`) · **Full Phased Specification:** [`Production_Integration_Roadmap.md`](./Production_Integration_Roadmap.md)

---

## 1. Current Verified Sandbox vs. Commercial Production Gap

- **Implemented & Verified Today (`IMPLEMENTED AND VERIFIED` / `SIMULATED DEMO`):** Full-stack wallet (`5` currencies), balanced double-entry `JournalEntry` accounting, `runInTransaction()` replica-set support (`RS-01`–`RS-04`), standalone `IdempotencyLock`, `SandboxPaymentProvider` (`SBX-*`), referral attribution (`0 VEs` pause), formula-safe CSV exports, `28` validated KPIs, and `migrate:atlas`.
- **Not Yet Connected (`NOT IMPLEMENTED`):** Live commercial payout gateways (RazorpayX, Cashfree, PayPal Payouts, Gift Voucher vendor APIs), signed HMAC settlement webhooks & async DLQ workers, S2S `AdRevenue` / `SessionLogs` / `TaskEvents` / `FeatureEvents` telemetry, Core Auth / SSO identity sync, `dataOrigin` partitioning, and Redis distributed rate limiting.

---

## 2. Six-Phase Production Rollout Plan

1. **Phase 1 — Production Infrastructure & Data Contracts (`NOT IMPLEMENTED`):** Dedicated M10+ MongoDB Atlas cluster (VPC peering + PITR backups), Secret Manager secret injection, CI/CD static IP allowlisting (`TC-23`), and S2S webhook contracts.
2. **Phase 2 — Schema Extensions & Ingestion Quarantine (`NOT IMPLEMENTED`):** Add `dataOrigin` (`'production' | 'simulated'`), `Withdrawal.gatewayTransactionRef`, separate virtual-vs-fiat validation, and `user_reconciliation_queue` conflict staging (`Auth/SSO` vs `Rewards Core` precedence **`NEEDS BUSINESS CONFIRMATION`**).
3. **Phase 3 — Live Payment Rails & Reconciliation (`NOT IMPLEMENTED`):** Replace `SandboxPaymentProvider` with commercial payout adapters behind idempotency keys, HMAC settlement/reversal webhooks, async retries, and automated ledger reconciliation.
4. **Phase 4 — Telemetry Pipelines & `6` Remaining KPIs (`NOT IMPLEMENTED`):** Connect `SessionLogs`, `TaskEvents`, `FeatureEvents`, and `AdRevenue` feeds (unlocking `KPI-06, 07, 08, 10, 27, 46`), and upgrade `AnalyticsService` to native `$group` pipelines.
5. **Phase 5 — Distributed Scale & Security Hardening (`NOT IMPLEMENTED`):** Move rate limiters to Redis, enforce MFA/step-up approval on high-value admin disbursements, and validate legal privacy compliance before any device fingerprinting (`NEEDS BUSINESS CONFIRMATION`).
6. **Phase 6 — Cutover, Monitoring & Incident Runbooks (`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION` for Render parity / `NOT IMPLEMENTED` for P1 alerts):** Capture Atlas snapshot, obtain stakeholder sign-off for `npm run migrate:atlas -- --apply --confirm-atlas-migration`, deploy cleanly, and verify synthetic `/api/health` + ledger-invariant alerts.
