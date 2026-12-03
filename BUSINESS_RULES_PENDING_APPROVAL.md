# VELOOP Rewards — Business Rules Pending Company Approval

**Status Classification:** **Pending company approval** (`NEEDS BUSINESS CONFIRMATION`)
**Policy Guarantee:** Engineering has **not** invented, hardcoded, or assumed unapproved fiat conversions, automated referral reward payouts, or clawback amounts. All unapproved automated credits remain safely paused (`0 VEs`).

---

## 1. Consolidated Open Business Decisions

| Rule ID | Business Area | Current Code Behavior (Safe Default) | Decision Required from VELOOP Management | Impacted Modules & KPIs |
| :--- | :--- | :--- | :--- | :--- |
| **BR-01** | **VE-to-Fiat Conversion Rate** (`USD`, `INR`, `EUR`) | `PayoutService` stores discrete integer VEs (`amountVes`) and payout tier fiat amount/currency (`Withdrawal.payoutCurrency` across `INR`, `USD`, `EUR`). Cross-currency FX conversion (`KPI-17`, unified `KPI-40` USD rollup) is **not** assumed. | Define canonical VE valuation (e.g., `100 VEs = $1.00 USD` or dynamic rate table) and per-currency FX rounding rules (`FLOOR` vs `HALF_UP`). | `PayoutService`, `AnalyticsService`, `KPI-17`, `KPI-40` |
| **BR-02** | **Automated Referral Reward Amount & Cap** | `ReferralService` records referral invites and attributed signups with `rewardAmountVes: 0` and `rewardRuleStatus: 'PENDING_BUSINESS_RULE'`. | Approve referrer bonus, referee signup bonus, max monthly referral cap per user, and eligible trigger currencies (`ves` vs `sves`). | `ReferralService`, `/api/auth/register`, `KPI-18`, `KPI-19` |
| **BR-03** | **Referral Qualification Trigger** | Referral signup attribution binds `referredByUserId` immediately at registration; no milestone unlock runs. | Confirm whether referral payout triggers on: (a) registration, (b) verified email/SSO, (c) first task/ad session, or (d) first completed payout. | `ReferralService`, `Referral` model, future webhook/task consumer |
| **BR-04** | **Referral Clawback & Abuse Policy** | Manual admin suspension (`PATCH /api/admin/users/:id/status`) revokes active JWTs via `tokenVersion`; no automated referral reversal runs. | Define fraud/self-referral clawback window (e.g., 7/14/30 days), device fingerprint retention GDPR/DPDP rules, and automatic VEs reversal permissions. | `Referral`, `WalletService`, privacy notices |
| **BR-05** | **Withdrawal Settlement SLA & Thresholds** | Payout minimums exist per `PayoutOption` (`SIMULATED_DEMO_DATA`); pending withdrawals await manual admin approval/rejection (`PENDING` -> `APPROVED`/`REJECTED`). | Approve official per-tier minimum/maximum VEs, daily/monthly velocity caps, KYC threshold above which withdrawals pause, and SLA hours (`KPI-41`). | `PayoutService`, `PayoutOption`, `KPI-41` |
| **BR-06** | **Canonical Settlement Timezone (`UTC` vs `IST`)** | All API date queries (`KPI-TEST-05`) and analytics aggregations use strict canonical UTC day boundaries (`00:00:00.000Z`–`23:59:59.999Z`). | Confirm whether executive/finance reporting cuts off at `UTC 00:00` or `IST 00:00 (UTC+05:30)` before enabling automated finance exports. | `AnalyticsService`, `KPI-02`, `KPI-05`, `KPI-09`, `KPI-40` |
| **BR-07** | **Net Earned Rewards vs `REFUND` / `ADMIN_CREDIT` Exclusion** | `WalletService` / `AnalyticsService` already keep `REFUND` credits excluded from organic reward earnings and isolate `ADMIN_CREDIT` adjustments (`KPI-TEST-02`). | Confirm management agreement for `KPI-21` (Net Earned VEs) and whether reversed payouts count in gross vs net velocity metrics. | `AnalyticsService`, `KPI-21`, `WalletTransaction` |
| **BR-08** | **`CANCELLED` Withdrawal State Semantics** | `Withdrawal` supports `CANCELLED`; `WS-03` blocks admin approve/reject on cancelled withdrawals so double refunds cannot occur. User self-cancel API is disabled pending policy. | Decide whether users can self-cancel `PENDING` withdrawals before admin review and define audit/cooldown rules. | `PayoutService`, `WithdrawalHistoryPage.tsx`, `KPI-39` |
| **BR-09** | **Fortune Wheel Prize Table & RTP Weights** | Fortune Wheel endpoint (`POST /api/wallet/spin`) uses deterministic simulated demo reward weights (`SIMULATED_DEMO_DATA`). | Approve commercial Return-to-Player (RTP) probabilities, daily spin caps, and SVEs staking conversion rules. | `WalletService`, `FortuneWheelModal.tsx`, `KPI-26` |
| **BR-10** | **12 Business-Rule KPI Definitions** | `AnalyticsService` computes `28` validated schema-backed KPIs; `12` business-dependent KPIs (`KPI-02, 05, 09, 16, 17, 20, 21, 26, 32, 39, 40 USD rollup, 41`) remain flagged `NEEDS BUSINESS CONFIRMATION`. | Sign off exact numerators, denominators, cohort windows, and active-user thresholds for each of the 12 KPIs in [`KPI_Validation_Report.md`](./KPI_Validation_Report.md). | `AnalyticsService`, `AdminAnalyticsTab.tsx` |
| **BR-11** | **Identity Reconciliation Precedence & Legacy Migration `--apply`** | Conflict hygiene scanner (`GET /api/admin/user-conflicts`) surfaces duplicates without mutating data; `npm run migrate:atlas` defaults to read-only dry-run (`P0-12`). | Confirm source-of-truth precedence (Core Auth SSO vs Rewards DB) and DBA backup sign-off before running `--apply --confirm-atlas-migration`. | `/server/scripts/migrateLegacyAtlas.ts`, `User` |

---

## 2. Safeguards Preventing Unapproved Business Logic from Running

1. **Zero Auto-Credited Referral Payouts:** Verified by `PH-03` (`rewardAmountVes === 0`, `rewardRuleStatus === 'PENDING_BUSINESS_RULE'`).
2. **Zero Cross-Currency USD Guessing:** `KPI-40` reports separate totals per currency (`INR`, `USD`, `EUR`) in `AnalyticsService` (`KPI-TEST-07`), never summing raw INR + USD + EUR or inventing a VE-to-USD rate.
3. **Zero Unapproved Telemetry Credit:** Verified by `E2E-04`: `POST /api/integrations/activity/events` validates and deduplicates incoming `AdRevenue`, `SessionLogs`, `TaskEvents`, and `FeatureEvents` telemetry without automatically crediting wallets until credit formulas are approved.
4. **Dry-Run Default Migration:** Verified by `P0-12`: running `npm run migrate:atlas` without `--apply --confirm-atlas-migration` performs zero writes.
