# VELOOP Rewards — Final Pending Approvals & Blocked Items

**GitHub Repository:** [`https://github.com/bindhusrigunji/veloop-rewards-updated`](https://github.com/bindhusrigunji/veloop-rewards-updated) (`main`, remote HEAD `3a83926`)  
**Live Render Deployment:** [`https://veloop-rewards-fpii.onrender.com/`](https://veloop-rewards-fpii.onrender.com/) (`GET /api/health` verified `2026-11-28T14:25:50Z`: `HTTP 200 healthy`, MongoDB Atlas `connected: true`, `persistent: true`, `supportsTransactions: true`)  
**Full Dependency Register:** [`FINAL_PENDING_TASKS_REPORT.md`](./FINAL_PENDING_TASKS_REPORT.md)

---

## 1. Waiting for Authorized Mentor Account (`WAITING FOR AUTHORIZED MENTOR ACCOUNT`)

- **Interactive Admin UI Walkthrough (Dashboard, Users & Wallets, Audit Trail, Payout Tiers, Analytics):** All `/api/admin/*` APIs, RBAC (`401`/`403`), filters, pagination, inline error banners, and CSV exports are verified in source and automated suites (`61 PASS · 0 FAIL · 1 NOT_TESTABLE`). Manual Admin UI login remains blocked solely because no mentor-authorized admin account was supplied and creating or promoting an admin account is strictly prohibited.

---

## 2. Company & Mentor Sign-Offs Required (`NEEDS BUSINESS CONFIRMATION`)

1. **Referral Reward Payout Rules:** Approve VEs reward amounts, qualification trigger (e.g., email/KYC vs first earn), expiry, and clawback window (`rewardAmountVes: 0`, `PENDING_BUSINESS_RULE`).
2. **`12` Business KPI Confirmations (`KPI-02, 05, 09, 16, 17, 20, 21, 26, 32, 39, 40, 41`):** Confirm canonical reporting timezone (`UTC` vs `IST`), official USD FX conversion rate per VE (`KPI-17` & unified `KPI-40` rollup), `REFUND` handling in net earned KPIs (`KPI-21`), Fortune Wheel RTP weights (`KPI-26`), `CANCELLED` display (`KPI-39`), and withdrawal SLA target (`KPI-41`).
3. **Identity Conflict Source Precedence:** Confirm authoritative precedence between Core Auth / SSO and Rewards Core prior to production `master_users` / `user_reconciliation_queue` merges.
4. **Device Fingerprinting Privacy & Compliance:** Legal GDPR/DPDP sign-off and retention policy before capturing hashed device fingerprints.
5. **Atlas Legacy Migration `--apply` Execution:** DBA/Mentor backup snapshot confirmation + explicit authorization before running `npm run migrate:atlas -- --apply --confirm-atlas-migration` against any populated cluster.

---

## 3. Manual UI & Environment Verification Remaining

- **`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION`:**
  1. Mobile responsive (`375px` hamburger drawer in `/src/components/Navbar.tsx`) & desktop Chrome UI walkthrough (`FINAL_MENTOR_DEMONSTRATION_GUIDE.md`).
  2. Post-push Render dashboard **Manual Restart** & byte-identical persistence verification on a designated non-production test user after GitHub sync.
- **`NOT TESTABLE` (Container Environment Limits):** Headless Chromium/Playwright browser clicks (no browser binary in container) and local `TC-23` Atlas test (ephemeral container IPs not allowlisted on Atlas Network Access).
- **`NOT IMPLEMENTED` (Production Only):** Live payment gateways (`SandboxPaymentProvider` active), HMAC webhooks/DLQ, S2S `AdRevenue`/`SessionLogs`/`TaskEvents`/`FeatureEvents` feeds, `dataOrigin` separation, and Redis multi-pod rate limiting.
