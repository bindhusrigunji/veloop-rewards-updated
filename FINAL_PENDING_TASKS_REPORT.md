# VELOOP Rewards — Final Pending Tasks & Dependencies Report

**Prepared Date (UTC):** `2026-11-28` (`14:26 UTC`)  
**GitHub Repository:** `https://github.com/bindhusrigunji/veloop-rewards-updated` (`main`, remote HEAD `3a83926`)  
**Live Render Deployment:** `https://veloop-rewards-fpii.onrender.com/` (`GET /api/health` verified `2026-11-28T14:25:50Z`: `HTTP 200 healthy`, MongoDB Atlas `connected: true`, `persistent: true`, `supportsTransactions: true`, existing `SIMULATED_DEMO_DATA` preserved)  
**Scope:** Exact technical, verification, business-rule (`NEEDS BUSINESS CONFIRMATION`), and commercial integration (`NOT IMPLEMENTED`) items remaining after full sandbox hardening (`61 PASS · 0 FAIL · 1 NOT_TESTABLE`, `0` TS errors, `0` CVEs). Payments use **`SandboxPaymentProvider` (`SIMULATED DEMO`)** only; real payment gateways and production feeds remain disconnected.

---

## 1. Waiting for Authorized Mentor Account (`WAITING FOR AUTHORIZED MENTOR ACCOUNT`)

| Task | Current Verification State | Exact Unblock Requirement | Responsible Owner |
| :--- | :--- | :--- | :--- |
| **Manual Admin UI Browser Walkthrough** | All `/api/admin/*` routes, RBAC (`401`/`403`), filters, pagination, and error banners are verified in code & isolated API tests; manual UI login stays unexecuted because creating/promoting admin credentials is forbidden. **`WAITING FOR AUTHORIZED MENTOR ACCOUNT`.** | Mentor or VELOOP admin supplies an authorized non-production admin account to walk through Admin Dashboard, Users & Wallets, Audit Trail, Payout Tiers, and Analytics tabs on Render. | Mentor / Project Owner |

---

## 2. Blocked Pending Company / Business Approval (`BLOCKED_PENDING_COMPANY_APPROVAL`)

| Task | Current Safe Behavior | Required Business Decision / Approval | Responsible Owner |
| :--- | :--- | :--- | :--- |
| **Referral Reward Payout Rules** | Referral codes, attribution, and self/duplicate anti-abuse checks are live, with `rewardAmountVes: 0` (`PENDING_BUSINESS_RULE`). | Define exact referrer/referee VEs amounts, qualification events (e.g., email/KYC vs first earn), expiry windows, and fraud clawback rules. | Product Owner / Growth Lead |
| **`12` Business KPI Confirmations** | Tracked in `KPI_Validation_Report.md` (`KPI-02, 05, 09, 16, 17, 20, 21, 26, 32, 39, 40, 41`). | Sign off on canonical timezone (`UTC` vs `IST`), USD FX rate per VE (`KPI-17`, `KPI-40` unified rollup), `REFUND` exclusion in earned KPIs (`KPI-21`), and withdrawal SLA hours (`KPI-41`). | Finance / Analytics / Product Lead |
| **Identity Conflict Precedence** | `GET /api/admin/user-conflicts` audits duplicates non-destructively without merging balances. | Approve authoritative source order (`Auth/SSO` vs `Rewards Core`) and `user_reconciliation_queue` adjudication policy. | Backend / Data Engineering Lead |
| **Device Fingerprinting Privacy Sign-Off** | Not implemented. | Formal GDPR/DPDP legal privacy approval, hashed-signal spec, and retention schedule before any fingerprinting is considered. | Legal / Privacy / AppSec Lead |
| **Atlas Legacy Migration `--apply`** | Dry-run (`npm run migrate:atlas`) & backfill tested in `P0-12`; never executed against live Atlas here. | Mentor/DBA captures manual MongoDB Atlas snapshot and explicitly authorizes `npm run migrate:atlas -- --apply --confirm-atlas-migration`. | DevOps / DBA / Mentor |

---

## 3. Not Implemented Commercial Integrations (`NOT_IMPLEMENTED`)

| Capability | Current Sandbox Placeholder | Production Implementation Needed | Dependencies |
| :--- | :--- | :--- | :--- |
| **Live Payment Gateways & Webhooks** | `SandboxPaymentProvider` (`SANDBOX_SIMULATED`, `SBX-*` refs) | RazorpayX/Cashfree UPI, PayPal Payouts, Gift Card vendor APIs, HMAC webhook verification, and async DLQ reconciliation workers. | Merchant API keys, KYC compliance, webhook secrets |
| **Upstream Event Telemetry Pipelines** | `SIMULATED_DEMO_DATA` claims & random Fortune Wheel | Live `SessionLogs`, `AdRevenue` S2S postbacks, `TaskEvents`, and `FeatureEvents` to unlock the `6` `NOT_TESTABLE` KPIs (`KPI-06, 07, 08, 10, 27, 46`). | Ad mediation SDK/S2S keys & core app event bus |
| **Production Environment Separation & Redis** | Shared sandbox schema; per-process rate limiter | Dedicated M10+ production Atlas cluster (VPC peering + PITR backups), `dataOrigin` filtering (`production` vs `simulated`), Redis distributed rate limiter, and `$group` KPI pipelines. | Cloud infra provisioning & Secret Manager |
| **Self-Service Withdrawal Cancellation** | Admin rejection/refund only | Optional user-facing `PATCH /api/withdrawals/:id/cancel` route (`PENDING`-only) and separate `CANCELLED` counter in `AnalyticsService` (`analyticsService.ts` currently groups `CANCELLED` with `rejectedCount`). | Product confirmation on cancellation cutoff |

---

## 4. Not Testable Inside Local/Container Runner (`NOT_TESTABLE` & `IMPLEMENTED_BUT_MANUAL_VERIFICATION_PENDING`)

| Item | Classification | Exact Cause & Next Verification Environment |
| :--- | :---: | :--- |
| **`TC-23` Live External Atlas Test Suite Run** | **`NOT_TESTABLE`** *(in container)* | Dynamic container outbound IPs fail Atlas Network Access; run `npm test` from an IP-allowlisted staging CI runner against staging Atlas. |
| **Automated Browser E2E (Playwright / Cypress)** | **`NOT_TESTABLE`** *(in container)* | Zero headless browser binaries (`chromium`/`playwright`/`cypress`) exist in the container; execute `MENTOR_DEMONSTRATION_CHECKLIST.md` in desktop/mobile Chrome. |
| **Post-Edit Render Restart & Atlas Persistence Parity** | **`IMPLEMENTED_BUT_MANUAL_VERIFICATION_PENDING`** | Pushing new workspace fixes to GitHub and performing a Render restart + wallet parity verification for a designated test account requires authorized push + Render dashboard access. |
