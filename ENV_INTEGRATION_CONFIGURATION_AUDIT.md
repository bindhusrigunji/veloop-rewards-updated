# VELOOP Rewards — Environment Variable & Integration Configuration Audit

**Audit Timestamp (UTC):** `2026-12-03T11:03:05Z`
**Audit Scope:** All **14** VELOOP payment gateway and telemetry environment variables defined in `/.env.example` (plus `SANDBOX_WEBHOOK_SECRET` referenced in `/server/services/paymentProvider.ts`)
**Security Policy:** Read-only credential inspection plus enforcement & verification of the `VELOOP_PRODUCTION_TELEMETRY_ENABLED` origin gate. Zero secret values displayed or exposed. Zero changes made to production environment variables, database records, or payout state. Live payment gateways remain disabled; `SandboxPaymentProvider` remains default (`mode: 'SANDBOX_SIMULATED'`).

---

## 1. Executive Summary

| Configuration Group | Variables Count | Valid Safe Defaults | Missing / Unconfigured (Fail-Closed) | Awaiting Company / Merchant Credentials |
| :--- | :---: | :---: | :---: | :---: |
| **Payment Gateway Toggle (`ENABLE_LIVE_PAYOUT_GATEWAYS`)** | **1** | **1** (`"false"` in `.env.example`, `undefined` at runtime -> fails closed) | — | Live opt-in awaits company & finance approval |
| **RazorpayX Merchant & Webhook Config** | **4** | — | **4** | **4** (`RAZORPAYX_KEY_ID`, `KEY_SECRET`, `ACCOUNT_NUMBER`, `WEBHOOK_SECRET`) |
| **Cashfree Merchant & Webhook Config** | **3** | — | **3** | **3** (`CASHFREE_CLIENT_ID`, `CLIENT_SECRET`, `WEBHOOK_SECRET`) |
| **PayPal Merchant & Webhook Config** | **4** | — | **4** | **4** (`PAYPAL_CLIENT_ID`, `CLIENT_SECRET`, `WEBHOOK_ID`, `WEBHOOK_SECRET`) |
| **Telemetry Toggle (`VELOOP_PRODUCTION_TELEMETRY_ENABLED`)** | **1** | **1** (`"false"` in `.env.example`, `undefined` at runtime) | — | Live feed opt-in awaits VELOOP core approval |
| **Telemetry S2S Secret (`VELOOP_INGESTION_SECRET`)** | **1** | — | **1** | **1** (`VELOOP_INGESTION_SECRET`) |
| **Total Audited Template Variables** | **14** | **2** | **12** | **14** (2 toggles await sign-off; 12 credentials missing) |

---

## 2. Variable-by-Variable Audit Matrix (All 14 Variables)

> **Container Runtime Inspection:** Confirmed no `.env`, `.env.local`, or `.env.production` files exist in `/app/applet`. All 14 variables are currently `UNDEFINED` in container `process.env`. Live Render hosted env vars are intentionally inaccessible externally and remain untouched.

| # | Variable Name | `.env.example` Default | Container `process.env` | Backend References | Validation & Runtime Usage | Frontend (`src/`) Leak? | Status |
| :---: | :--- | :---: | :---: | :--- | :--- | :---: | :--- |
| **1** | `ENABLE_LIVE_PAYOUT_GATEWAYS` | `"false"` | `UNDEFINED` | `server/services/paymentProvider.ts:232, 292` | Parsed strictly as `.trim().toLowerCase() === 'true'`; anything else disables live gateway opt-in (`503`). Even when `"true"`, `DisabledExternalGatewayAdapter` remains non-operational without vendor onboarding. `SandboxPaymentProvider` stays default. | **None (0)** | **Valid safe default (`false`) — live enablement awaits company approval** |
| **2** | `RAZORPAYX_KEY_ID` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:184` | Checked via `.trim()` non-empty check in `getPaymentGatewayReadinessSnapshot()` and `DisabledExternalGatewayAdapter.assertConfigured()`. Missing raises `503 GATEWAY_NOT_CONFIGURED`. | **None (0)** | **Missing — awaiting official RazorpayX credentials** |
| **3** | `RAZORPAYX_KEY_SECRET` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:185` | Checked via `.trim()` non-empty check in readiness & fail-closed adapter guard (`503` when missing). Never returned by `/api/admin/integration-readiness`. | **None (0)** | **Missing — awaiting official RazorpayX credentials** |
| **4** | `RAZORPAYX_ACCOUNT_NUMBER` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:186` | Checked via `.trim()` non-empty check in readiness & fail-closed adapter guard (`503` when missing). | **None (0)** | **Missing — awaiting official RazorpayX credentials** |
| **5** | `RAZORPAYX_WEBHOOK_SECRET` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:187, 189, 320, 379` | Used strictly server-side by `verifyWebhookHmacSignature()` (`crypto.timingSafeEqual` over `req.rawBody` bytes + `±300s` replay window). Missing secret fails closed (`503`). | **None (0)** | **Missing — awaiting official RazorpayX webhook secret** |
| **6** | `CASHFREE_CLIENT_ID` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:196` | Checked via `.trim()` non-empty check in readiness & fail-closed adapter guard (`503` when missing). | **None (0)** | **Missing — awaiting official Cashfree credentials** |
| **7** | `CASHFREE_CLIENT_SECRET` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:197` | Checked via `.trim()` non-empty check in readiness & fail-closed adapter guard (`503` when missing). Never exposed to client or admin JSON. | **None (0)** | **Missing — awaiting official Cashfree credentials** |
| **8** | `CASHFREE_WEBHOOK_SECRET` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:198, 200, 320, 379` | Server-side HMAC-SHA256 verification key for `POST /api/integrations/webhooks/payments/cashfree`; fails closed (`503`) if missing. | **None (0)** | **Missing — awaiting official Cashfree webhook secret** |
| **9** | `PAYPAL_CLIENT_ID` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:207` | Checked via `.trim()` non-empty check in readiness & fail-closed adapter guard (`503` when missing). | **None (0)** | **Missing — awaiting official PayPal credentials** |
| **10** | `PAYPAL_CLIENT_SECRET` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:208` | Checked via `.trim()` non-empty check in readiness & fail-closed adapter guard (`503` when missing). | **None (0)** | **Missing — awaiting official PayPal credentials** |
| **11** | `PAYPAL_WEBHOOK_ID` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:209` | Checked via `.trim()` non-empty check in readiness & fail-closed adapter guard (`503` when missing). | **None (0)** | **Missing — awaiting official PayPal webhook config** |
| **12** | `PAYPAL_WEBHOOK_SECRET` | *(blank)* | `UNDEFINED` | `server/services/paymentProvider.ts:210, 212, 320, 379` | Server-side HMAC-SHA256 verification key for `POST /api/integrations/webhooks/payments/paypal`; fails closed (`503`) if missing. | **None (0)** | **Missing — awaiting official PayPal webhook secret** |
| **13** | `VELOOP_PRODUCTION_TELEMETRY_ENABLED` | `"false"` | `UNDEFINED` | `server/services/activityIngestionService.ts:161-169, 265-270, 307-320` | Parsed strictly as `.trim().toLowerCase() === 'true'`. Rejects `dataOrigin: 'VELOOP_PRODUCTION'` payloads with HTTP `503 PRODUCTION_TELEMETRY_DISABLED` unless explicitly `"true"`, keeping `VELOOP_STAGE` and `SIMULATED_TEST_FIXTURE` isolated (`E2E-05` PASS). Also governs readiness flags (`productionOriginEnabled`). | **None (0)** | **Valid safe default (`false`) & runtime gate enforced — production rollout awaits company approval** |
| **14** | `VELOOP_INGESTION_SECRET` | *(blank)* | `UNDEFINED` | `server/services/activityIngestionService.ts:74-116, 306, 314-316` | Required for `POST /api/integrations/activity/events`; verified server-side via `crypto.timingSafeEqual` over `req.rawBody` bytes + `±300s` timestamp check (`401` on bad HMAC/stale timestamp, `503 INGESTION_NOT_CONFIGURED` when unset — even if `VELOOP_PRODUCTION_TELEMETRY_ENABLED=true`). | **None (0)** | **Missing — awaiting official VELOOP Core S2S secret** |

---

## 3. Additional Audit Findings & Non-Blocking Recommendations

1. **Undocumented 15th Optional Code Reference (`SANDBOX_WEBHOOK_SECRET`):**
   - `/server/services/paymentProvider.ts:316` checks `process.env.SANDBOX_WEBHOOK_SECRET` when verifying webhooks on `POST /api/integrations/webhooks/payments/sandbox`. If omitted, the sandbox webhook route safely fails closed with HTTP `503 GATEWAY_NOT_CONFIGURED`. Documenting `SANDBOX_WEBHOOK_SECRET=` in `.env.example` can be done later only if signed sandbox webhook testing is enabled outside tests.
2. **Telemetry Origin Gate (`VELOOP_PRODUCTION_TELEMETRY_ENABLED`) — Implemented & Verified (`E2E-05` PASS):**
   - `verifyActivitySourceSignature()` (`server/services/activityIngestionService.ts:67-116`) runs first and rejects missing `VELOOP_INGESTION_SECRET` (`503 INGESTION_NOT_CONFIGURED`) or invalid HMAC/timestamps (`401 UNAUTHORIZED_SOURCE`).
   - `validateAndNormalizeActivityEvent()` and `ingestActivityEvent()` (`server/services/activityIngestionService.ts:161-169, 265-270`) now reject `dataOrigin: 'VELOOP_PRODUCTION'` events with HTTP `503 PRODUCTION_TELEMETRY_DISABLED` unless `VELOOP_PRODUCTION_TELEMETRY_ENABLED` is explicitly `'true'`, while leaving `VELOOP_STAGE` and `SIMULATED_TEST_FIXTURE` operational and isolated.
3. **Vendor-Specific Webhook Signature Headers (`Cashfree` / `PayPal`):**
   - `/server/routes/integrationRoutes.ts:34-37` reads `x-veloop-webhook-signature`, `x-razorpay-signature`, and `x-webhook-signature`. When official Cashfree (`x-webhook-signature`) and PayPal (`PAYPAL-TRANSMISSION-SIG` asymmetric verification flow) adapters are implemented in a future release, align each provider's signature header parsing and verification scheme accordingly.
4. **Zero Client-Side Secret Exposure:**
   - None of the 14 variables use the `VITE_` client prefix, none appear in `/src`, and compiled production bundles (`dist/assets/*.js`) contain zero references or secrets. Admin readiness diagnostics (`GET /api/admin/integration-readiness`) require valid admin JWT authentication (`401`/`403`) and expose only variable names and boolean configured flags.
5. **Hosted Render Environment Note:**
   - The hosted Render service has not yet received the unpushed workspace edits (`integrationRoutes.ts`, `activityIngestionService.ts`, `.env.example`), so `GET /api/admin/integration-readiness` and telemetry gating are verified locally via `test:e2e` until the workspace is synced to GitHub `main`.

---

## 4. Actual Verification Results (`2026-12-03T11:02:45Z–11:03:05Z`)

All automated checks ran in isolated test mode (`unset MONGODB_URI MONGODB_URL MONGO_URL`) without touching production env vars or Atlas records:

| Check / Suite | Scope Verified | Observed Outcome |
| :--- | :--- | :--- |
| **`npm run test:e2e`** (`test/e2eWorkflowAndIntegrationTests.ts`) | `E2E-01`–`E2E-05`, specifically `E2E-05`: missing `VELOOP_INGESTION_SECRET` (`503` even when prod flag true), invalid HMAC / stale timestamp (`401`), disabled `VELOOP_PRODUCTION_TELEMETRY_ENABLED` unset & `"false"` (`503 PRODUCTION_TELEMETRY_DISABLED`, `0` DB writes), `VELOOP_STAGE` & `SIMULATED_TEST_FIXTURE` (`201` isolated), enabled `"true"` (`201` + `200` duplicate dedup, `0` wallet balance change), and live gateways disabled (`SANDBOX_SIMULATED`, `realTransfersEnabled: false`). | **5 PASS, 0 FAIL** (`exit 0`) |
| **`npm run test:hardening`** (`test/platformHardeningTests.ts`) | Referrals, `SandboxPaymentProvider`, DB precedence/masking, input/CORS hardening, and `NODE_ENV=production` demo-seed guard (`PH-01`–`PH-09`). | **9 PASS, 0 FAIL** (`exit 0`) |
| **`npm run test:p0`** (`test/p0ReliabilitySecurityTests.ts`) | Double-entry journals, concurrency/rollback locks, `P0-06` client bundle guard, JWT revocation/lockout, CSV escaping, pagination, and migration dry-run (`P0-01`–`P0-12`). | **12 PASS, 0 FAIL** (`exit 0`) |
| **TypeScript Lint (`tsc --noEmit`)** | Full codebase static type check. | **PASS (`0` errors)** |
| **Production Build (`npm run build` / `vite build`)** | Client production bundle compilation (`dist/`). | **PASS (`721ms`)** |
