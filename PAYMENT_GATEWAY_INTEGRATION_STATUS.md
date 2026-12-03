# VELOOP Rewards — Payment Gateway Integration Status

**Active Provider Mode:** `SandboxPaymentProvider` (`mode: 'SANDBOX_SIMULATED'`, simulated `SBX-*` references, **zero real money transferred**)
**Automated Verification:** `E2E-03` **PASS**, `PH-04` **PASS**, `WS-01`–`WS-07` **PASS**, `P0-05`/`P0-09`/`P0-10` **PASS**

---

## 1. Status Summary by Classification

| Component / Capability | Classification | Evidence & Current Behavior |
| :--- | :--- | :--- |
| **Provider-Independent Gateway Interface (`PaymentProvider`)** | **Completed and verified** | `/server/services/paymentProvider.ts` decouples `PayoutService` from vendor SDKs with `getStatus()`, `initiatePayout()`, and `getGatewayReadiness()`. |
| **Active `SandboxPaymentProvider`** | **Completed and verified** | Validates INR UPI (`@`), INR Bank (`account:ifsc`), USD PayPal (email), and EUR SEPA IBAN (`E2E-01`, `PH-04`), generating simulated `SBX-*` references safely. |
| **Fail-Closed External Gateway Stubs (`RazorpayX`, `Cashfree`, `PayPal`)** | **Implemented but not externally verified** | `DisabledExternalGatewayAdapter` returns HTTP `503 GATEWAY_NOT_CONFIGURED` (`PaymentGatewayError`) unless `ENABLE_LIVE_PAYOUT_GATEWAYS=true` and vendor secrets exist (`E2E-03`). Real vendor disbursements remain blocked intentionally without live credentials. |
| **HMAC-SHA256 Webhook Signature & Replay Window Verification** | **Completed and verified** (isolated test secret) | `verifyWebhookHmacSignature()` computes HMAC-SHA256 over the exact unmodified `req.rawBody` bytes captured in `/server/app.ts`, compares digests using `crypto.timingSafeEqual`, and rejects stale timestamps outside `±300s` (`E2E-03`). |
| **Webhook Idempotency & Persistent Event Log (`GatewayWebhookEvent`)** | **Completed and verified** (isolated test secret) | `/server/models/GatewayWebhookEvent.ts` enforces unique `(gateway, webhookEventId)` compound index; duplicate callbacks return HTTP `200` with `deduplicated: true` (`E2E-03`). |
| **Admin Integration Readiness Diagnostic (`GET /api/admin/integration-readiness`)** | **Completed and verified** | Admin-only RBAC endpoint (`401`/`403` verified in `E2E-02`) reports boolean configuration flags without exposing secret values. |
| **Live Merchant Account Disbursement & Vendor Callback Testing** | **Blocked by missing credentials or APIs** | Requires VELOOP merchant KYC/KYB, RazorpayX/Cashfree/PayPal API keys, webhook signing secrets, and finance approval (`ENABLE_LIVE_PAYOUT_GATEWAYS`). |

---

## 2. Implemented Architecture & API Surface

1. **Raw Body Capture (`/server/app.ts`):**
   - `express.json({ limit: '100kb', verify })` stores the exact `Buffer` on `req.rawBody` before JSON parsing so vendor HMAC checks match raw payload bytes identically.
2. **Webhook Ingestion Route (`/server/routes/integrationRoutes.ts`):**
   - Endpoint: `POST /api/integrations/webhooks/payments/:gateway` (`gateway` ∈ `sandbox | razorpayx | cashfree | paypal`).
   - Protected by `rateLimiter`, fail-closed webhook secret check (`503` if `RAZORPAYX_WEBHOOK_SECRET`, `CASHFREE_WEBHOOK_SECRET`, `PAYPAL_WEBHOOK_SECRET`, or `SANDBOX_WEBHOOK_SECRET` is unset), header digest normalization (`sha256=` prefix stripped), timing-safe verification, and duplicate `webhookEventId` suppression.
   - Important safety guardrail: incoming webhook records persist strictly in `gatewaywebhookevents` as normalized audit events and **do not bypass** admin payout state locks or perform automated ledger disbursements until live reconciliation rules are finalized.
3. **Environment Variable Readiness Template (`/.env.example`):**
   - Added empty placeholders for `ENABLE_LIVE_PAYOUT_GATEWAYS`, `SANDBOX_WEBHOOK_SECRET`, `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`, `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAYX_WEBHOOK_SECRET`, `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, `CASHFREE_WEBHOOK_SECRET`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, and `PAYPAL_WEBHOOK_SECRET`.

---

## 3. Go-Live Prerequisites (Remaining External Work)

1. Provision merchant payout accounts (`RazorpayX`, `Cashfree`, and/or `PayPal Payouts`) under VELOOP corporate legal entity.
2. Implement vendor HTTP client adapters behind `PaymentProvider` using signed `process.env` credentials only in isolated staging first.
3. Configure vendor dashboard callback URL to `https://veloop-rewards-fpii.onrender.com/api/integrations/webhooks/payments/<gateway>` and set the matching `*_WEBHOOK_SECRET` in Render.
4. Connect verified settlement/failure webhook transitions to `PayoutService` with dead-letter retry queues and finance reconciliation sign-off.
