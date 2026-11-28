# VELOOP Rewards — Final Mentor Demonstration Guide

**GitHub Repository:** [`https://github.com/bindhusrigunji/veloop-rewards-updated`](https://github.com/bindhusrigunji/veloop-rewards-updated) (`main`, remote HEAD `3a83926`)  
**Live Render Deployment:** [`https://veloop-rewards-fpii.onrender.com/`](https://veloop-rewards-fpii.onrender.com/) (`GET /api/health` verified `2026-11-28T14:25:50Z`: `HTTP 200 healthy`, MongoDB Atlas `connected: true`, `persistent: true`, `supportsTransactions: true`)  
**Extended Checklist Reference:** [`MENTOR_DEMONSTRATION_CHECKLIST.md`](./MENTOR_DEMONSTRATION_CHECKLIST.md)

---

## 1. 5-Minute Live Evaluation Script

1. **Automated Suite & Production Bundle Hygiene (~1 min):** Run `unset MONGODB_URI MONGODB_URL MONGO_URL && npm test && npm run lint && npm run build` (`61 PASS · 0 FAIL · 1 NOT_TESTABLE [TC-23]`, `0` TS errors) and scan `dist/assets/*.js` confirming `0` embedded demo credentials or `/auth/demo-login` strings (`P0-06`).
2. **Hosted Health & API Catalog (~30 sec):** Open `https://veloop-rewards-fpii.onrender.com/api/health` (`connected: true`, `persistent: true`, `supportsTransactions: true`) and `/api-docs`.
3. **Registration, Daily Claim, Wheel & Ledger (~1.5 min):** Register a sandbox user on `/register` (`1,000 VEs`), trigger **Claim Daily Bonus** (`+250 VEs`, `+1 Spin`, 24h lock) and **Fortune Wheel** (`-1 Spin` + prize), then inspect `/transactions` showing `balanceBefore -> balanceAfter`.
4. **Idempotent Withdrawal & RBAC (~1.5 min):** On `/payout`, submit a `3,000 VEs` sandbox tier twice with the same idempotency key and show `/withdrawals` creates only `1` withdrawal and `1` debit (`SANDBOX_SIMULATED`). Verify `/admin` returns `"Access Restricted"` and `GET /api/admin/users` returns `HTTP 403` for regular users (unauthenticated `401`). *(Live Admin UI demo remains **`WAITING FOR AUTHORIZED MENTOR ACCOUNT`**.)*

---

## 2. Manual Browser & Mobile Responsive Verification (`IMPLEMENTED BUT NEEDS MANUAL VERIFICATION`)

Because no Chromium/Playwright binary exists inside the container, verify interactively in desktop (`1280px+`) and mobile (`375px`) Chrome/Firefox:
- **Mobile (`375px`):** Open hamburger drawer (`md:hidden` in `/src/components/Navbar.tsx`), check single-column card layout across `/wallet`, `/payout`, `/transactions`, `/withdrawals`, and confirm zero clipped controls or horizontal scrollbars.
- **Auth & Error Recovery:** Confirm production `/login` hides 1-click demo login buttons, weak passwords fail inline on `/register`, and offline network errors show `Retry` banners on Wallet/Payout/Transactions pages.

---

## 3. Non-Destructive Same-Account Re-Login & Render Restart Persistence Procedure

1. **Same-Account Logout/Re-Login (Verified `2026-11-28T14:24:31Z` on `USR-1795875872572-EFF341`):** Sign in, record `GET /api/wallet` + `GET /api/wallet/transactions`, click Logout (`POST /api/auth/logout`, confirm stale JWT fails with `401`), and log back into the same account verifying byte-identical balances and history.
2. **Safe Render Restart Check (Non-Destructive):** Ensure an Atlas snapshot exists; log in with one designated test user on Render, record `GET /api/wallet`, `GET /api/wallet/transactions`, and `GET /api/withdrawals`, trigger **Manual Restart** in the authorized Render dashboard, wait for `GET /api/health` `HTTP 200`, and re-verify identical balances/records with zero existing data modified and no unapproved `migrate:atlas --apply`.
