# VELOOP Rewards — Activity Data Integration Status (`AdRevenue`, `SessionLogs`, `TaskEvents`, `FeatureEvents`)

**Current Classification:** S2S ingestion schema, authentication, `VELOOP_PRODUCTION` opt-in gate, deduplication & separation pipeline implemented and unit/E2E verified (`E2E-04`, `E2E-05` PASS); live upstream VELOOP telemetry feeds remain **Blocked by missing credentials or APIs** (`productionFeedConnected: false`).

---

## 1. Status Summary by Classification

| Capability | Classification | Verification / Current State |
| :--- | :--- | :--- |
| **Canonical Telemetry Model (`ActivityEvent`)** | **Completed and verified** | `/server/models/ActivityEvent.ts` defines schema validation for `AD_REVENUE`, `SESSION_LOG`, `TASK_EVENT`, and `FEATURE_EVENT` with unique `(sourceSystem, eventDomain, eventId)` deduplication index. |
| **Strict `dataOrigin` Separation & `VELOOP_PRODUCTION` Gate (`SIMULATED_TEST_FIXTURE` / `VELOOP_STAGE` / `VELOOP_PRODUCTION`)** | **Completed and verified** | Rejects `VELOOP_PRODUCTION` payloads with HTTP `503 PRODUCTION_TELEMETRY_DISABLED` unless `VELOOP_PRODUCTION_TELEMETRY_ENABLED=true`, keeps `VELOOP_STAGE` and `SIMULATED_TEST_FIXTURE` isolated, and leaves seeded `SIMULATED_DEMO_DATA` analytics unaffected (`productionDataConnected: false`, `E2E-04`, `E2E-05` PASS). |
| **Fail-Closed S2S Authentication & Replay Window** | **Completed and verified** (isolated test secret) | `/server/services/activityIngestionService.ts` requires `VELOOP_INGESTION_SECRET`, verifies `HMAC-SHA256` (`X-Veloop-Signature`) over raw bytes via `crypto.timingSafeEqual`, and rejects expired/future timestamps outside `±300s` (`E2E-04`, `E2E-05`). |
| **Payload Sanitization & Domain Metric Bounds** | **Completed and verified** | Blocks `$`-prefixed NoSQL keys anywhere in nested metadata, validates finite non-negative revenue/duration metrics, requires `adNetwork`/`impressionCount` for `AD_REVENUE`, `durationSec` for `SESSION_LOG`, `taskId` for `TASK_EVENT`, and `featureName` for `FEATURE_EVENT`. |
| **Zero Automatic Unapproved Wallet Mutation** | **Completed and verified** | Ingesting valid telemetry returns `walletCredited: false` and `creditStatus: 'PENDING_REWARD_ENGINE_APPROVAL'`; user wallet balances remain untouched (`E2E-04`, `E2E-05`). |
| **Live Upstream VELOOP Event Stream Connection** | **Blocked by missing credentials or APIs** | Upstream VELOOP AdMob/AppLovin, session telemetry, task engine, and feature analytics services have not provided `VELOOP_INGESTION_SECRET` or live webhooks (`VELOOP_PRODUCTION_TELEMETRY_ENABLED=false`). |

---

## 2. Endpoint & Payload Contract

- **Route:** `POST /api/integrations/activity/events` (rate-limited via `rateLimiter`).
- **Required Headers (when `VELOOP_INGESTION_SECRET` is configured):**
  - `X-Veloop-Signature`: HMAC-SHA256 hex (optional `sha256=` prefix) of `<unix_seconds>.<raw_json_body>` or `<raw_json_body>`
  - `X-Veloop-Timestamp`: Unix epoch seconds (must be within `±300s` of server clock)
- **Fail-Closed Behavior:** When `VELOOP_INGESTION_SECRET` is unset, endpoint responds `503 TELEMETRY_INGESTION_NOT_CONFIGURED`. When headers fail verification, responds `401`. Duplicate `(sourceSystem, eventDomain, eventId)` responds `200` with `deduplicated: true`.
- **Admin Readiness Inspection:** `GET /api/admin/integration-readiness` surfaces `telemetryIngestion.productionFeedConnected`, domain list, and collection record count cleanly without exposing secrets.

---

## 3. Required Steps Before Production Reward Attribution

1. Provision `VELOOP_INGESTION_SECRET` and set `VELOOP_PRODUCTION_TELEMETRY_ENABLED=true` only in VELOOP staging/production environments.
2. Approve reward attribution rules in [`BUSINESS_RULES_PENDING_APPROVAL.md`](./BUSINESS_RULES_PENDING_APPROVAL.md) defining how validated `AD_REVENUE` and `TASK_EVENT` telemetry convert into `WalletService.credit()` operations with balanced `JournalEntry` legs.
3. Connect existing seeded `SIMULATED_DEMO_DATA` dashboards to toggle or filter `VELOOP_PRODUCTION` events once live ingestion volume begins.
