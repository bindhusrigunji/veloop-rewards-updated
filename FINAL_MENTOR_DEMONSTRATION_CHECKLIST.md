# VELOOP Rewards — Final Mentor Demonstration Checklist

**GitHub Target:** `https://github.com/bindhusrigunji/veloop-rewards-updated` (`main`)
**Live Deployment:** `https://veloop-rewards-fpii.onrender.com/`
**Latest Verified Suite Status:** **66 PASS · 0 FAIL · 1 NOT_TESTABLE** (`npm run test:e2e`, `npm test`, `npm run test:security`, `npm run test:kpi`, `npm run test:hardening`, `npm run test:p0`, `npm run test:replset`)

---

## 1. Pre-Demo Health & Sync Check (1 Minute)

- [ ] **Sync Workspace Changes First:** Push verified local updates from this workspace to `https://github.com/bindhusrigunji/veloop-rewards-updated` (`main`) and let Render build with `npm install && npm run build` (`vite build` + `tsx server.ts`).
- [ ] **Check Live Health (`GET /api/health`):** Confirm `HTTP 200`, `status: "healthy"`, `database.mode: "atlas"`, `database.connected: true`, `database.persistent: true`, `database.supportsTransactions: true`.
- [ ] **Confirm Production Safeguards:** Verify Login page shows **zero** quick-demo login buttons in production (`P0-06`) and `SandboxPaymentProvider` disclosure is clear (`SIMULATED_DEMO_DATA`).

---

## 2. Live User Journey Walkthrough (3 Minutes)

- [ ] **Register New User (`/register`):** Create a fresh test account (optionally using referral code `VEL-DEMO01`); show automatic `1,000 VEs / 10 Gems / 50 Tokens / 2 Spins` wallet provisioning and `0` automatic referral bonus pending business confirmation.
- [ ] **Daily Claim & Fortune Wheel (`/wallet`):** Claim daily reward (`+250 VEs`, `+1 Spin`), then attempt a second claim to demonstrate 24-hour cooldown enforcement. Open Fortune Wheel, spin once, and show updated wallet balances.
- [ ] **Immutable Ledger (`/transactions`):** Open ledger history and highlight `balanceBefore`, `balanceAfter`, currency filters, and `CSV Export` (formula-injection hardened).
- [ ] **Sandbox Payout & Idempotency (`/payout`, `/withdrawals`):** Submit a sandbox UPI (`test@upi`) or Bank/PayPal withdrawal; verify immediate VE reservation, detail modal, and status (`PENDING`).
- [ ] **Mobile `375px` Layout Spot Check:** Toggle browser DevTools to `375x812` and verify hamburger drawer (`Navbar.tsx`), responsive filters, scrollable modals, and clean URL wrapping in `/api-docs`.

---

## 3. Admin, Readiness & Security Walkthrough (Mentor Account Required)

- [ ] **RBAC Negative Check:** While logged in as the regular test user, navigate to `/admin` (or request `/api/admin/users`) and verify immediate access denial (`HTTP 403`).
- [ ] **Authorized Admin Walkthrough (`BLOCKED_PENDING_AUTHORIZED_ADMIN` until mentor logs in):**
  - Sign in using a mentor-supplied admin credential (`role: 'admin'`).
  - Open **Admin Overview** -> inspect **Integration Readiness** (`GET /api/admin/integration-readiness`: confirms `SandboxPaymentProvider` active, external gateways fail-closed `503`, `productionFeedConnected: false`).
  - Open **Withdrawals** -> approve one pending sandbox payout (`SBX-*` simulated ref) and reject another (`REFUND` credit reversal + 100% VEs restoration).
  - Open **Analytics & Referrals** -> show UTC presets, `KPI-40` per-currency breakdown (`INR`/`USD`/`EUR`), ledger parity (`balanceDriftUsers: 0`), and `SIMULATED_DEMO_DATA` boundary.
- [ ] **Atlas Persistence Check:** Follow the 3-step test-account restart verification in [`DATABASE_PERSISTENCE_VERIFICATION.md`](./DATABASE_PERSISTENCE_VERIFICATION.md).

---

## 4. Deliverable Reports Index

| Report | Focus |
| :--- | :--- |
| [`REVIEW_FEEDBACK_IMPLEMENTATION_REPORT.md`](./REVIEW_FEEDBACK_IMPLEMENTATION_REPORT.md) | 77% feedback traceability & completion statuses |
| [`BUSINESS_RULES_PENDING_APPROVAL.md`](./BUSINESS_RULES_PENDING_APPROVAL.md) | Open FX, referral payout, KPI & SLA sign-offs |
| [`PAYMENT_GATEWAY_INTEGRATION_STATUS.md`](./PAYMENT_GATEWAY_INTEGRATION_STATUS.md) | `SandboxPaymentProvider`, fail-closed adapters & webhook HMAC/replay |
| [`VELOOP_ACTIVITY_DATA_INTEGRATION_STATUS.md`](./VELOOP_ACTIVITY_DATA_INTEGRATION_STATUS.md) | `AdRevenue`/`SessionLogs`/`TaskEvents`/`FeatureEvents` ingestion & boundaries |
| [`ADMIN_DASHBOARD_VERIFICATION_REPORT.md`](./ADMIN_DASHBOARD_VERIFICATION_REPORT.md) | Admin API, RBAC, analytics, CSV & mobile audit |
| [`END_TO_END_TEST_EVIDENCE.md`](./END_TO_END_TEST_EVIDENCE.md) | Exact outputs for all `66 PASS / 0 FAIL / 1 NOT_TESTABLE` tests |
| [`ENV_INTEGRATION_CONFIGURATION_AUDIT.md`](./ENV_INTEGRATION_CONFIGURATION_AUDIT.md) | Audit of all 14 gateway/telemetry env vars & `E2E-05` telemetry gate |
| [`SECURITY_VERIFICATION_REPORT.md`](./SECURITY_VERIFICATION_REPORT.md) | Security architecture, `500` masking, `dist/` scan & `bun audit` findings |
| [`DATABASE_PERSISTENCE_VERIFICATION.md`](./DATABASE_PERSISTENCE_VERIFICATION.md) | Live Atlas health, replica-set transactions & safe restart check |
