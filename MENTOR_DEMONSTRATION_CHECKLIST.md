# VELOOP Rewards — Mentor Demonstration & Verification Checklist

Use this non-destructive checklist during live evaluation to verify the **5-minute core walkthrough**, **manual desktop & mobile responsive UI flows**, **RBAC protection**, **same-account logout/re-login persistence**, and **post-restart MongoDB Atlas persistence** without altering production/demo records or running unapproved migrations.

- **GitHub Repository:** `https://github.com/bindhusrigunji/veloop-rewards-updated` (`main`, remote HEAD `3a83926`)
- **Live Render URL:** `https://veloop-rewards-fpii.onrender.com/` (`GET /api/health` verified `2026-11-28T14:25:50Z`: `HTTP 200 healthy`, MongoDB Atlas `connected: true`, `persistent: true`, `supportsTransactions: true`)
- **Verified Baseline:** `61 PASS · 0 FAIL · 1 NOT_TESTABLE (TC-23)` · **Scope:** `SIMULATED DEMO` (`SandboxPaymentProvider`; real payments/production feeds `NOT IMPLEMENTED`) · **Admin UI:** `WAITING FOR AUTHORIZED MENTOR ACCOUNT`

---

## Part 1 — 5-Minute Live Technical Walkthrough

1. **Terminal Pre-Flight Check (`~1 min`):**
   - Execute isolated suites (`unset MONGODB_URI MONGODB_URL MONGO_URL && npm test && npm run lint && npm run build`) confirming **`61 PASS · 0 FAIL · 1 NOT_TESTABLE (TC-23)`** and `0` TypeScript errors.
   - Verify production JS bundle (`dist/assets/*.js`) contains **0 occurrences** of `/auth/demo-login`, `AdminSecure123!`, `Password123!`, or `1-Click Demo Login`.
2. **Health & Sandbox Boundary Check (`~30 sec`):**
   - Open `https://veloop-rewards-fpii.onrender.com/api/health` and confirm `"status": "healthy"`, `"mode": "atlas"`, `"connected": true`, `"persistent": true`, `"pingOk": true`.
   - Open `/api-docs` to review documented endpoints across Auth, Wallet, Payouts, Withdrawals, Referrals, and Admin RBAC.
3. **User Onboarding, Double-Entry Ledger & Rewards (`~1.5 min`):**
   - Register a clean evaluation user at `/register` (e.g., `mentor.eval.01@example.com` — optionally passing a `VEL-*` referral code from another test user).
   - Confirm `/wallet` displays starter balances (`1,000 VEs`, `10 Gems`, `50 Tokens`, `2 Spins`) and referral code (`rewardAmountVes: 0`, `PENDING_BUSINESS_RULE`).
   - Trigger **Claim Daily Bonus** (`+250 VEs`, `+1 Spin`) and **Fortune Wheel Spin** (`-1 Spin` + prize credit), then verify immediate repeat claim shows the `24h` cooldown alert.
   - Open `/transactions` and verify every row records matching `balanceBefore` $\rightarrow$ `balanceAfter` values.
4. **Duplicate Withdrawal & Sandbox Payout Flow (`~1.5 min`):**
   - Visit `/payout`, submit a `3,000 VEs` UPI sandbox tier (`₹250 Sandbox`), then re-submit using the same idempotency key or rapid double-click — verify only **one** withdrawal and **one** `-3,000 VEs` deduction appear on `/withdrawals`.
5. **RBAC Boundary Verification (`~30 sec`):**
   - While logged in as the regular test user, test direct access to `/admin` (client renders `"Access Restricted"`) and confirm `GET /api/admin/users` with the user's Bearer JWT returns **`HTTP 403`** (unauthenticated returns **`HTTP 401`**).

---

## Part 2 — Manual Browser E2E & Mobile Responsive UI Checklist (`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION`)

*(Replaces container-untestable headless browser automation; responsive Tailwind layouts and `md:hidden` mobile navigation drawer exist in source, and automated container checks remain `NOT TESTABLE`. Verify in Chrome/Firefox desktop `1280px+` and mobile `375px` viewports with zero DevTools console errors.)*

- [ ] **Mobile Navigation & Responsive Layout (`375px`):** Open hamburger menu (`md:hidden` drawer in `Navbar.tsx`), verify single-column card stacking on `/wallet`, `/payout`, `/transactions`, and `/withdrawals`, and confirm zero clipped buttons or unintended horizontal page overflow.
- [ ] `/login` (Production build): Email/password sign-in works; **1-Click Demo Login buttons are hidden/absent**; wrong password surfaces inline error alert without clearing cleanly or throwing `window.alert`.
- [ ] `/register`: Weak password triggers 8+ mixed-case/digit inline validation; duplicate email returns `409` inline error; `?ref=VEL-...` query param pre-fills referral input.
- [ ] `/wallet`: 5 currency cards render accurately; Daily Claim button disables on cooldown; Fortune Wheel modal opens/closes cleanly and updates balances live; inline `Wallet Sync Error` banner renders with working `Retry` button on simulated network offline.
- [ ] `/payout`: All 4 payout families and `INR`/`USD`/`EUR` badges load dynamically; selecting invalid beneficiary input renders inline validation; simulated network error shows `Failed to Load Payout Catalog` + `Retry`.
- [ ] `/transactions`: Currency/Type filters and pagination update cleanly; simulated network error displays `Failed to Load Transactions` + `Retry`.
- [ ] `/withdrawals`: Filter tabs (`ALL`/`PENDING`/`APPROVED`/`REJECTED`), recipient formatting, `SANDBOX_SIMULATED` badge, and detail modal render cleanly without horizontal overflow on mobile.
- [ ] `/admin` (**`WAITING FOR AUTHORIZED MENTOR ACCOUNT`** until mentor supplies admin credentials): Dashboard, Users & Wallets status moderation + credit/debit, Withdrawal Approve (`SBX-*`) / Reject (`REFUND`), Payout Tiers create + toggle active/inactive, Audit Trail filters, CSV export formula-safety check, and Analytics UTC presets.

---

## Part 3 — Non-Destructive Render + MongoDB Atlas Persistence Procedure

**Safety Rules:** Do **NOT** delete existing user data, reset Atlas collections, or run `migrate:atlas --apply` unless a snapshot backup is confirmed and explicitly approved.

1. **Pre-Restart Baseline (Designated Test User Only):**
   - Verify current Atlas snapshot backup exists in MongoDB Atlas.
   - Sign in as one explicitly designated non-production test user (not `demo@veloop.test`) on `https://veloop-rewards-fpii.onrender.com/`.
   - Record before-restart values from API responses / UI:
     - `GET /api/health` (`connected: true`, `persistent: true`)
     - `GET /api/wallet` (`ves`, `sves`, `gems`, `tokens`, `spins`)
     - Latest `transactionId` and `balanceAfter` from `GET /api/wallet/transactions?page=1&limit=10`
     - Latest `withdrawalId`, `status`, and `requestedAt` from `GET /api/withdrawals`
2. **Authorized Render Service Restart:**
   - In the authorized Render Dashboard for `veloop-rewards-fpii`, click **Manual Restart** (`Restart latest deploy`).
   - Poll `GET /api/health` until `HTTP 200` (`"status": "healthy"`, `"connected": true`, `"persistent": true`).
3. **Same-Account Logout/Re-Login & Post-Restart Parity Verification:**
   - First verify same-account logout (`POST /api/auth/logout`, stale JWT rejected with `401`) and re-login return identical balances, transactions, and withdrawals (automated baseline verified at `2026-11-28T14:24:31Z` for `USR-1795875872572-EFF341`).
   - Sign back into the **exact same designated test account** after Render restarts and confirm `GET /api/wallet`, `GET /api/wallet/transactions`, and `GET /api/withdrawals` return **byte-identical balances, transaction IDs, and withdrawal statuses** without demo re-seeding.
   - Pending Company Approvals (`NEEDS BUSINESS CONFIRMATION`): referral VEs rules, 12 business KPIs, UTC vs. IST cutoff, USD FX rates, conflict precedence, legal privacy sign-off for any device fingerprinting, and Atlas `--apply` migration approval after backup.
