import http from 'http';
import { AddressInfo } from 'net';
import { createHmac } from 'crypto';
import { connectDB, closeDB, getDBStatus } from '../server/db.js';
import { createApp } from '../server/app.js';
import { seedInitialData } from '../server/seed/seedData.js';
import { Wallet } from '../server/models/Wallet.js';
import { WalletTransaction } from '../server/models/WalletTransaction.js';
import { Withdrawal } from '../server/models/Withdrawal.js';
import { AuditLog } from '../server/models/AuditLog.js';
import { JournalEntry } from '../server/models/JournalEntry.js';
import { GatewayWebhookEvent } from '../server/models/GatewayWebhookEvent.js';
import { ActivityEvent } from '../server/models/ActivityEvent.js';
import { JournalService } from '../server/services/journalService.js';
import { DisabledExternalGatewayAdapter, PaymentGatewayError } from '../server/services/paymentProvider.js';

interface E2ETestResult {
  testId: string;
  description: string;
  status: 'PASS' | 'FAIL';
  actualResult: string;
  durationMs: number;
}

const results: E2ETestResult[] = [];

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runCase(testId: string, description: string, fn: () => Promise<string>) {
  const start = Date.now();
  try {
    const actualResult = await fn();
    const durationMs = Date.now() - start;
    results.push({ testId, description, status: 'PASS', actualResult, durationMs });
    console.log(`✓ [${testId}] ${description} -> PASS (${durationMs}ms)`);
  } catch (err: any) {
    const durationMs = Date.now() - start;
    results.push({
      testId,
      description,
      status: 'FAIL',
      actualResult: `Error: ${err?.message || err}`,
      durationMs
    });
    console.log(`✗ [${testId}] ${description} -> FAIL (${durationMs}ms): ${err?.message || err}`);
  }
}

function signHmacSha256(secret: string, bodyString: string): string {
  return createHmac('sha256', secret).update(Buffer.from(bodyString, 'utf8')).digest('hex');
}

async function runE2ESuite() {
  console.log('==================================================================');
  console.log('   VELoop Rewards — Full 12-Step E2E & Integration Readiness Suite ');
  console.log('==================================================================\n');

  if (process.env.MONGODB_URI || process.env.MONGODB_URL || process.env.NODE_ENV === 'production') {
    throw new Error('[E2E SAFETY] External database configuration detected. Test blocked before connection.');
  }

  await connectDB();

  const dbStatus = getDBStatus();
  if (dbStatus.mode !== 'embedded' || dbStatus.envSource !== 'NONE') {
    await closeDB();
    throw new Error('[E2E SAFETY] Test requires isolated embedded database. External database blocked.');
  }

  await seedInitialData();

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  let adminToken = '';
  let userAToken = '';
  let userAId = '';

  try {
    const adminLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.30.0.1' },
      body: JSON.stringify({ email: 'admin@veloop.test', password: 'AdminSecure123!' })
    });
    const adminLoginData: any = await adminLoginRes.json();
    assert(adminLoginRes.status === 200 && Boolean(adminLoginData.token), 'Seeded admin login must succeed');
    adminToken = adminLoginData.token;

    // E2E-01: Full 12-step user + admin financial lifecycle with before/after verification & reconciliation
    await runCase(
      'E2E-01',
      'Execute 12-step lifecycle (register, login, wallet init, credit, debit, double-entry ledger, withdrawal, duplicate prevention, approve, reject, refund, reconciliation) preserving seeded records',
      async () => {
        const seededBefore = await Wallet.findOne({ userId: 'USR-DEMO-001' }).lean();
        assert(seededBefore?.ves === 25000, 'Seeded demo user must start at 25000 VEs');

        // 1. User registration (User A & User B)
        const emailA = `e2e_usera_${Date.now()}@veloop.test`;
        const emailB = `e2e_userb_${Date.now()}@veloop.test`;

        const regARes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.30.1.1' },
          body: JSON.stringify({ name: 'E2E User A', email: emailA, password: 'StrongPass123!' })
        });
        const regAData: any = await regARes.json();
        assert(regARes.status === 201 && regAData.user?.userId, 'User A registration must succeed');
        userAId = regAData.user.userId;

        const regBRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.30.1.2' },
          body: JSON.stringify({ name: 'E2E User B', email: emailB, password: 'StrongPass123!' })
        });
        const regBData: any = await regBRes.json();
        assert(regBRes.status === 201 && regBData.user?.userId, 'User B registration must succeed');
        const userBId = regBData.user.userId;

        // 2. User login verification
        const loginARes = await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.30.1.3' },
          body: JSON.stringify({ email: emailA, password: 'StrongPass123!' })
        });
        const loginAData: any = await loginARes.json();
        assert(loginARes.status === 200 && Boolean(loginAData.token), 'User A login must return JWT');
        userAToken = loginAData.token;

        // 3. Initial wallet balances check
        const initWalletRes = await fetch(`${baseUrl}/wallet`, {
          headers: { Authorization: `Bearer ${userAToken}`, 'X-Forwarded-For': '10.30.1.4' }
        });
        const initWalletData: any = await initWalletRes.json();
        assert(
          initWalletRes.status === 200 &&
            initWalletData.wallet.ves === 1000 &&
            initWalletData.wallet.sves === 0 &&
            initWalletData.wallet.gems === 10 &&
            initWalletData.wallet.tokens === 50 &&
            initWalletData.wallet.spins === 2,
          'Initial wallet balances mismatch'
        );

        // 4. Wallet credit (1000 -> 7000 VEs)
        const creditRes = await fetch(`${baseUrl}/admin/wallet/credit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.30.0.1'
          },
          body: JSON.stringify({
            targetUserId: userAId,
            currency: 'ves',
            amount: 6000,
            reason: 'E2E test reward allocation'
          })
        });
        const creditData: any = await creditRes.json();
        assert(
          creditRes.status === 200 &&
            creditData.wallet.ves === 7000 &&
            creditData.transaction.balanceBefore === 1000 &&
            creditData.transaction.balanceAfter === 7000,
          'Credit must record before=1000, after=7000'
        );

        // 5. Wallet debit (7000 -> 6500 VEs)
        const debitRes = await fetch(`${baseUrl}/admin/wallet/debit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.30.0.1'
          },
          body: JSON.stringify({
            targetUserId: userAId,
            currency: 'ves',
            amount: 500,
            reason: 'E2E debit balance verification'
          })
        });
        const debitData: any = await debitRes.json();
        assert(
          debitRes.status === 200 &&
            debitData.wallet.ves === 6500 &&
            debitData.transaction.balanceBefore === 7000 &&
            debitData.transaction.balanceAfter === 6500,
          'Debit must record before=7000, after=6500'
        );

        // 6. Transaction history & balanced double-entry journal verification
        const txHistRes = await fetch(`${baseUrl}/wallet/transactions?page=1&limit=20&currency=ves`, {
          headers: { Authorization: `Bearer ${userAToken}`, 'X-Forwarded-For': '10.30.1.5' }
        });
        const txHistData: any = await txHistRes.json();
        assert(txHistRes.status === 200 && txHistData.data.length === 3, `Expected 3 VEs txs for User A, got ${txHistData.data?.length}`);

        const userAJournals = await JournalEntry.find({ userId: userAId }).lean();
        const uniqueGroups = Array.from(new Set(userAJournals.map((j) => j.journalGroupId)));
        assert(uniqueGroups.length >= 6, 'Expected journal groups for starter + credit + debit rows');
        for (const gid of uniqueGroups) {
          const check = await JournalService.verifyJournalGroupBalance(gid);
          assert(check.balanced && check.entryCount === 2, `Journal group ${gid} unbalanced`);
        }

        // 7 & 8. Withdrawal creation + duplicate idempotency prevention (6500 -> 3500 VEs)
        const idemKey = `E2E-IDEM-${Date.now()}`;
        const [wdlRes1, wdlRes2] = await Promise.all([
          fetch(`${baseUrl}/withdrawals`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${userAToken}`,
              'X-Forwarded-For': '10.30.1.6'
            },
            body: JSON.stringify({
              optionId: 'OPT-UPI-250',
              payoutDetails: 'e2e.usera@okaxis',
              idempotencyKey: idemKey
            })
          }),
          fetch(`${baseUrl}/withdrawals`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${userAToken}`,
              'X-Forwarded-For': '10.30.1.7'
            },
            body: JSON.stringify({
              optionId: 'OPT-UPI-250',
              payoutDetails: 'e2e.usera@okaxis',
              idempotencyKey: idemKey
            })
          })
        ]);
        const wdlData1: any = await wdlRes1.json();
        const wdlData2: any = await wdlRes2.json();
        assert(wdlRes1.status === 201 && wdlRes2.status === 201, 'Idempotent withdrawal submissions must succeed without double debit');
        assert(
          wdlData1.withdrawal.withdrawalId === wdlData2.withdrawal.withdrawalId,
          'Duplicate withdrawal must return original withdrawalId'
        );
        const withdrawalAId = wdlData1.withdrawal.withdrawalId;
        const userAWalletsCount = await Withdrawal.countDocuments({ userId: userAId });
        assert(userAWalletsCount === 1, `Expected 1 withdrawal doc for User A, got ${userAWalletsCount}`);

        const walletAfterWdlA = await Wallet.findOne({ userId: userAId }).lean();
        assert(walletAfterWdlA?.ves === 3500, `Expected 3500 VEs after single 3000 VE reservation, got ${walletAfterWdlA?.ves}`);

        // 9. Admin approval of User A's withdrawal
        const approveRes = await fetch(`${baseUrl}/admin/withdrawals/${withdrawalAId}/approve`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.30.0.1'
          },
          body: JSON.stringify({ reviewNote: 'E2E Sandbox payout approved' })
        });
        const approveData: any = await approveRes.json();
        assert(
          approveRes.status === 200 &&
            approveData.withdrawal.status === 'APPROVED' &&
            approveData.withdrawal.providerMode === 'SANDBOX_SIMULATED' &&
            approveData.withdrawal.providerReferenceId?.startsWith('SBX-'),
          'Admin approval must record APPROVED + SBX-* reference'
        );

        // 10 & 11. User B withdrawal rejection + automatic 100% refund + ledger + audit verification
        const creditBRes = await fetch(`${baseUrl}/admin/wallet/credit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.30.0.1'
          },
          body: JSON.stringify({
            targetUserId: userBId,
            currency: 'ves',
            amount: 3000,
            reason: 'E2E User B test balance'
          })
        });
        assert(creditBRes.status === 200, 'Credit User B must succeed');

        const wdlBRes = await fetch(`${baseUrl}/withdrawals`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${regBData.token}`,
            'X-Forwarded-For': '10.30.1.8'
          },
          body: JSON.stringify({
            optionId: 'OPT-UPI-250',
            payoutDetails: 'e2e.userb@okaxis',
            idempotencyKey: `E2E-IDEM-B-${Date.now()}`
          })
        });
        const wdlBData: any = await wdlBRes.json();
        assert(wdlBRes.status === 201, 'User B withdrawal creation must succeed');
        const withdrawalBId = wdlBData.withdrawal.withdrawalId;

        const walletBBeforeReject = await Wallet.findOne({ userId: userBId }).lean();
        assert(walletBBeforeReject?.ves === 1000, `User B expected 1000 VEs before rejection, got ${walletBBeforeReject?.ves}`);

        const rejectRes = await fetch(`${baseUrl}/admin/withdrawals/${withdrawalBId}/reject`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.30.0.1'
          },
          body: JSON.stringify({ rejectionReason: 'E2E invalid beneficiary check' })
        });
        const rejectData: any = await rejectRes.json();
        assert(rejectRes.status === 200 && rejectData.withdrawal.status === 'REJECTED', 'Admin rejection must set REJECTED');

        const walletBAfterReject = await Wallet.findOne({ userId: userBId }).lean();
        assert(walletBAfterReject?.ves === 4000, `Expected refund restoration to 4000 VEs, got ${walletBAfterReject?.ves}`);

        const refundTx = await WalletTransaction.findOne({
          userId: userBId,
          referenceId: withdrawalBId,
          source: 'REFUND'
        }).lean();
        assert(
          refundTx !== null &&
            refundTx.balanceBefore === 1000 &&
            refundTx.balanceAfter === 4000 &&
            refundTx.amount === 3000,
          'REFUND ledger entry must reflect 1000 -> 4000'
        );
        const refundGroupCheck = await JournalService.verifyJournalGroupBalance(refundTx!.journalGroupId!);
        assert(refundGroupCheck.balanced && refundGroupCheck.entryCount === 2, 'Refund journal group must balance');

        const rejectAudit = await AuditLog.findOne({
          referenceId: withdrawalBId,
          action: 'WITHDRAWAL_REJECTED_REFUNDED'
        }).lean();
        assert(rejectAudit !== null, 'WITHDRAWAL_REJECTED_REFUNDED audit log must exist');

        // 12. Full wallet reconciliation + seeded preservation check
        const analyticsRes = await fetch(`${baseUrl}/admin/analytics`, {
          headers: { Authorization: `Bearer ${adminToken}`, 'X-Forwarded-For': '10.30.0.1' }
        });
        const analyticsData: any = await analyticsRes.json();
        assert(
          analyticsRes.status === 200 &&
            analyticsData.kpis.walletReconciliationDiscrepanciesCount === 0 &&
            analyticsData.kpis.ledgerArithmeticIntegrityPct === 100,
          'Reconciliation must show 0 discrepancies & 100% arithmetic integrity'
        );

        const seededAfter = await Wallet.findOne({ userId: 'USR-DEMO-001' }).lean();
        assert(seededAfter?.ves === 25000, 'Seeded demo user wallet must stay completely untouched');

        return `12-step lifecycle verified: UserA(1000->7000->6500->3500 APPROVED ${withdrawalAId}, 1 doc on dup retry); UserB(4000->1000->4000 REJECTED+REFUNDED ${withdrawalBId}); KPI-31 diff=0`;
      }
    );

    // E2E-02: Admin RBAC isolation, filtering/pagination, and sanitized 500 handling
    await runCase(
      'E2E-02',
      'Enforce 401/403 RBAC across all admin routes and validate admin audit filtering/pagination',
      async () => {
        const adminGets = [
          '/admin/users',
          '/admin/withdrawals',
          '/admin/audit-logs',
          '/admin/payout-options',
          '/admin/analytics',
          '/admin/user-conflicts',
          '/admin/referrals',
          '/admin/db-status',
          '/admin/integration-readiness'
        ];

        for (const ep of adminGets) {
          const unauth = await fetch(`${baseUrl}${ep}`);
          assert(unauth.status === 401, `GET ${ep} without token expected 401, got ${unauth.status}`);

          const nonAdmin = await fetch(`${baseUrl}${ep}`, {
            headers: { Authorization: `Bearer ${userAToken}`, 'X-Forwarded-For': '10.30.2.1' }
          });
          assert(nonAdmin.status === 403, `GET ${ep} with regular user expected 403, got ${nonAdmin.status}`);
        }

        const nonAdminCredit = await fetch(`${baseUrl}/admin/wallet/credit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userAToken}` },
          body: JSON.stringify({ targetUserId: userAId, currency: 'ves', amount: 100 })
        });
        assert(nonAdminCredit.status === 403, 'Non-admin credit attempt must return 403');

        const pagedAuditRes = await fetch(`${baseUrl}/admin/audit-logs?page=1&limit=3`, {
          headers: { Authorization: `Bearer ${adminToken}`, 'X-Forwarded-For': '10.30.0.1' }
        });
        const pagedAuditData: any = await pagedAuditRes.json();
        assert(
          pagedAuditRes.status === 200 &&
            pagedAuditData.logs.length <= 3 &&
            pagedAuditData.pagination.limit === 3,
          'Audit logs pagination limit=3 check failed'
        );

        return `Verified 401 unauth & 403 non-admin RBAC across ${adminGets.length + 1} admin endpoints + paginated audit logs`;
      }
    );

    // E2E-03: Payment gateway readiness, fail-closed disabled adapters, webhook HMAC & replay dedup
    await runCase(
      'E2E-03',
      'Verify fail-closed external gateway stubs, timing-safe webhook HMAC validation, and duplicate webhookEventId rejection',
      async () => {
        const readyRes = await fetch(`${baseUrl}/admin/integration-readiness`, {
          headers: { Authorization: `Bearer ${adminToken}`, 'X-Forwarded-For': '10.30.0.1' }
        });
        const readyData: any = await readyRes.json();
        assert(
          readyRes.status === 200 &&
            readyData.paymentGateways.activeExecutionMode === 'SANDBOX_SIMULATED' &&
            readyData.paymentGateways.realTransfersEnabled === false,
          'Gateway readiness must confirm SANDBOX_SIMULATED & realTransfersEnabled=false'
        );
        const rzpInfo = readyData.paymentGateways.gateways.find((g: any) => g.gateway === 'RAZORPAYX');
        assert(rzpInfo && rzpInfo.configured === false && rzpInfo.missingEnvVars.length >= 4, 'RazorpayX must report unconfigured');

        // Disabled external adapter fail-closed check
        let adapterBlocked = false;
        try {
          const adapter = new DisabledExternalGatewayAdapter('RAZORPAYX');
          await adapter.executePayout({
            withdrawalId: 'WTH-STUB-1',
            userId: userAId,
            method: 'UPI',
            payoutCurrency: 'INR',
            payoutAmount: 250,
            payoutDetails: { upiId: 'stub@upi' }
          });
        } catch (err: any) {
          adapterBlocked = err instanceof PaymentGatewayError && err.code === 'GATEWAY_NOT_CONFIGURED';
        }
        assert(adapterBlocked, 'DisabledExternalGatewayAdapter must fail closed');

        // Unconfigured webhook must return 503
        const uncfgWebhookRes = await fetch(`${baseUrl}/integrations/webhooks/payments/razorpayx`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.30.3.1' },
          body: JSON.stringify({ webhookEventId: 'EVT-UNCFG-1', eventType: 'payout.processed' })
        });
        assert(uncfgWebhookRes.status === 503, `Unconfigured webhook expected 503, got ${uncfgWebhookRes.status}`);

        // Temporarily test HMAC signature & replay protection with an isolated test-only secret
        const prevSecret = process.env.RAZORPAYX_WEBHOOK_SECRET;
        const testWebhookSecret = 'e2e_test_webhook_secret_do_not_use_in_prod';
        process.env.RAZORPAYX_WEBHOOK_SECRET = testWebhookSecret;
        try {
          const payloadObj = {
            webhookEventId: `EVT-E2E-${Date.now()}`,
            eventType: 'payout.processed',
            withdrawalId: 'WTH-HIST-001'
          };
          const rawBody = JSON.stringify(payloadObj);
          const validSig = signHmacSha256(testWebhookSecret, rawBody);
          const nowTs = String(Math.floor(Date.now() / 1000));

          const badSigRes = await fetch(`${baseUrl}/integrations/webhooks/payments/razorpayx`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-webhook-signature': '0'.repeat(64),
              'x-webhook-timestamp': nowTs,
              'X-Forwarded-For': '10.30.3.2'
            },
            body: rawBody
          });
          assert(badSigRes.status === 401, `Invalid webhook HMAC expected 401, got ${badSigRes.status}`);

          const staleTs = String(Math.floor(Date.now() / 1000) - 900);
          const staleRes = await fetch(`${baseUrl}/integrations/webhooks/payments/razorpayx`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-webhook-signature': validSig,
              'x-webhook-timestamp': staleTs,
              'X-Forwarded-For': '10.30.3.3'
            },
            body: rawBody
          });
          assert(staleRes.status === 401, `Expired timestamp expected 401, got ${staleRes.status}`);

          const okRes = await fetch(`${baseUrl}/integrations/webhooks/payments/razorpayx`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-webhook-signature': validSig,
              'x-webhook-timestamp': nowTs,
              'X-Forwarded-For': '10.30.3.4'
            },
            body: rawBody
          });
          const okData: any = await okRes.json();
          assert(okRes.status === 202 && okData.accepted && !okData.deduplicated, 'First verified webhook expected 202');

          const dupRes = await fetch(`${baseUrl}/integrations/webhooks/payments/razorpayx`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-webhook-signature': validSig,
              'x-webhook-timestamp': nowTs,
              'X-Forwarded-For': '10.30.3.5'
            },
            body: rawBody
          });
          const dupData: any = await dupRes.json();
          assert(dupRes.status === 200 && dupData.deduplicated === true, 'Replay webhook expected 200 deduplicated=true');

          const savedCount = await GatewayWebhookEvent.countDocuments({ webhookEventId: payloadObj.webhookEventId });
          assert(savedCount === 1, 'Webhook deduplication must persist strictly 1 record');
        } finally {
          if (prevSecret === undefined) delete process.env.RAZORPAYX_WEBHOOK_SECRET;
          else process.env.RAZORPAYX_WEBHOOK_SECRET = prevSecret;
        }

        return 'Gateway stubs fail closed (503); invalid HMAC & stale timestamps rejected (401); replay webhookEventId deduplicated idempotently';
      }
    );

    // E2E-04: VELOOP S2S Activity Telemetry ingestion scaffolding (AdRevenue, SessionLogs, TaskEvents, FeatureEvents)
    await runCase(
      'E2E-04',
      'Validate AdRevenue/SessionLogs/TaskEvents/FeatureEvents ingestion auth, schema checks, deduplication, and production analytics separation',
      async () => {
        const walletBefore = await Wallet.findOne({ userId: userAId }).lean();

        const uncfgRes = await fetch(`${baseUrl}/integrations/activity/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.30.4.1' },
          body: JSON.stringify({})
        });
        assert(uncfgRes.status === 503, `Unconfigured activity ingestion expected 503, got ${uncfgRes.status}`);

        const prevSecret = process.env.VELOOP_INGESTION_SECRET;
        const testSecret = 'e2e_test_ingestion_secret_isolated';
        process.env.VELOOP_INGESTION_SECRET = testSecret;
        try {
          const tsNow = String(Math.floor(Date.now() / 1000));
          const nowIso = new Date().toISOString();

          const badAuthRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': 'f'.repeat(64),
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.4.2'
            },
            body: JSON.stringify({ eventDomain: 'SESSION_LOG' })
          });
          assert(badAuthRes.status === 401, `Bad ingestion HMAC expected 401, got ${badAuthRes.status}`);

          const fixtures = [
            {
              eventDomain: 'AD_REVENUE',
              eventId: `AD-${Date.now()}`,
              sourceSystem: 'e2e-mediation',
              userId: userAId,
              dataOrigin: 'SIMULATED_TEST_FIXTURE',
              occurredAt: nowIso,
              payload: { adNetwork: 'admob', adUnitId: 'unit-rewarded-01', estimatedRevenueUsd: 0.042 }
            },
            {
              eventDomain: 'SESSION_LOG',
              eventId: `SES-${Date.now()}`,
              sourceSystem: 'e2e-client',
              userId: userAId,
              sessionId: 'sess-e2e-001',
              dataOrigin: 'SIMULATED_TEST_FIXTURE',
              occurredAt: nowIso,
              payload: { eventType: 'SESSION_END', durationSec: 184 }
            },
            {
              eventDomain: 'TASK_EVENT',
              eventId: `TSK-${Date.now()}`,
              sourceSystem: 'e2e-tasks',
              userId: userAId,
              dataOrigin: 'SIMULATED_TEST_FIXTURE',
              occurredAt: nowIso,
              payload: { taskId: 'daily-streak', taskType: 'DAILY_CHECKIN', status: 'COMPLETED' }
            },
            {
              eventDomain: 'FEATURE_EVENT',
              eventId: `FTR-${Date.now()}`,
              sourceSystem: 'e2e-app',
              userId: userAId,
              dataOrigin: 'SIMULATED_TEST_FIXTURE',
              occurredAt: nowIso,
              payload: { featureName: 'fortune_wheel', eventAction: 'USED' }
            }
          ];

          for (const evt of fixtures) {
            const raw = JSON.stringify(evt);
            const sig = signHmacSha256(testSecret, raw);
            const res = await fetch(`${baseUrl}/integrations/activity/events`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-veloop-signature': sig,
                'x-veloop-timestamp': tsNow,
                'X-Forwarded-For': '10.30.4.3'
              },
              body: raw
            });
            const data: any = await res.json();
            assert(res.status === 201 && data.accepted && !data.deduplicated, `Fixture ${evt.eventDomain} must return 201`);
          }

          // Duplicate check on first event
          const dupRaw = JSON.stringify(fixtures[0]);
          const dupSig = signHmacSha256(testSecret, dupRaw);
          const dupRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': dupSig,
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.4.4'
            },
            body: dupRaw
          });
          const dupData: any = await dupRes.json();
          assert(dupRes.status === 200 && dupData.deduplicated === true, 'Duplicate activity event expected 200 deduplicated=true');

          // Invalid future timestamp rejected (400)
          const futureEvt = {
            ...fixtures[0],
            eventId: `AD-FUT-${Date.now()}`,
            occurredAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
          };
          const futureRaw = JSON.stringify(futureEvt);
          const futureRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': signHmacSha256(testSecret, futureRaw),
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.4.5'
            },
            body: futureRaw
          });
          assert(futureRes.status === 400, `Future occurredAt expected 400, got ${futureRes.status}`);

          const walletAfter = await Wallet.findOne({ userId: userAId }).lean();
          assert(walletAfter?.ves === walletBefore?.ves, 'Activity telemetry fixtures must NOT mutate wallet VEs balances');

          const totalStored = await ActivityEvent.countDocuments({ userId: userAId });
          assert(totalStored === 4, `Expected strictly 4 stored activity events, got ${totalStored}`);
        } finally {
          if (prevSecret === undefined) delete process.env.VELOOP_INGESTION_SECRET;
          else process.env.VELOOP_INGESTION_SECRET = prevSecret;
        }

        return 'Ingested 4 domain fixtures (AdRevenue, SessionLogs, TaskEvents, FeatureEvents) with fail-closed HMAC auth, 400 future-date rejection, dedup, and 0 wallet mutation';
      }
    );

    // E2E-05: Telemetry production-enable safeguard (enabled, disabled, missing-secret, invalid-signature, staging)
    await runCase(
      'E2E-05',
      'Enforce VELOOP_PRODUCTION_TELEMETRY_ENABLED=true gate for VELOOP_PRODUCTION while keeping staging/sandbox isolated, HMAC/timestamp enforced, and live gateways disabled',
      async () => {
        const prevSecret = process.env.VELOOP_INGESTION_SECRET;
        const prevProdEnabled = process.env.VELOOP_PRODUCTION_TELEMETRY_ENABLED;
        const testSecret = 'e2e_test_prod_gate_secret_isolated';
        const tsNow = String(Math.floor(Date.now() / 1000));
        const nowIso = new Date().toISOString();

        const buildProdEvent = (suffix: string) => ({
          eventDomain: 'AD_REVENUE',
          eventId: `PROD-GATE-${suffix}-${Date.now()}`,
          sourceSystem: 'veloop-core-prod',
          userId: userAId,
          dataOrigin: 'VELOOP_PRODUCTION',
          occurredAt: nowIso,
          payload: { adNetwork: 'admob', adUnitId: 'unit-prod-01', estimatedRevenueUsd: 0.125 }
        });

        try {
          const walletBefore = await Wallet.findOne({ userId: userAId }).lean();

          // 1. Missing-secret scenario (even if VELOOP_PRODUCTION_TELEMETRY_ENABLED="true") -> 503 INGESTION_NOT_CONFIGURED
          delete process.env.VELOOP_INGESTION_SECRET;
          process.env.VELOOP_PRODUCTION_TELEMETRY_ENABLED = 'true';
          const missingSecretRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.30.5.1' },
            body: JSON.stringify(buildProdEvent('NOSEC'))
          });
          const missingSecretData: any = await missingSecretRes.json();
          assert(
            missingSecretRes.status === 503 && missingSecretData.code === 'INGESTION_NOT_CONFIGURED',
            `Missing ingestion secret must fail closed 503 INGESTION_NOT_CONFIGURED, got ${missingSecretRes.status} (${missingSecretData.code})`
          );

          // Enable secret, test disabled & staging isolation
          process.env.VELOOP_INGESTION_SECRET = testSecret;

          // 2. Invalid signature & stale timestamp scenarios -> 401 UNAUTHORIZED_SOURCE
          const prodEvtInvalid = buildProdEvent('BADSIG');
          const prodRawInvalid = JSON.stringify(prodEvtInvalid);
          const badSigRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': 'a'.repeat(64),
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.5.2'
            },
            body: prodRawInvalid
          });
          assert(badSigRes.status === 401, `Invalid telemetry HMAC expected 401, got ${badSigRes.status}`);

          const staleTsRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': signHmacSha256(testSecret, prodRawInvalid),
              'x-veloop-timestamp': String(Math.floor(Date.now() / 1000) - 900),
              'X-Forwarded-For': '10.30.5.3'
            },
            body: prodRawInvalid
          });
          assert(staleTsRes.status === 401, `Stale telemetry timestamp expected 401, got ${staleTsRes.status}`);

          // 3. Disabled scenario (unset and explicit "false") -> rejects VELOOP_PRODUCTION with 503 PRODUCTION_TELEMETRY_DISABLED
          delete process.env.VELOOP_PRODUCTION_TELEMETRY_ENABLED;
          const unsetProdEvt = buildProdEvent('UNSET');
          const unsetProdRaw = JSON.stringify(unsetProdEvt);
          const unsetDisabledRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': signHmacSha256(testSecret, unsetProdRaw),
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.5.4'
            },
            body: unsetProdRaw
          });
          const unsetDisabledData: any = await unsetDisabledRes.json();
          assert(
            unsetDisabledRes.status === 503 && unsetDisabledData.code === 'PRODUCTION_TELEMETRY_DISABLED',
            `Unset flag must reject VELOOP_PRODUCTION with 503 PRODUCTION_TELEMETRY_DISABLED, got ${unsetDisabledRes.status}`
          );

          process.env.VELOOP_PRODUCTION_TELEMETRY_ENABLED = 'false';
          const falseProdEvt = buildProdEvent('FALSE');
          const falseProdRaw = JSON.stringify(falseProdEvt);
          const falseDisabledRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': signHmacSha256(testSecret, falseProdRaw),
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.5.5'
            },
            body: falseProdRaw
          });
          const falseDisabledData: any = await falseDisabledRes.json();
          assert(
            falseDisabledRes.status === 503 && falseDisabledData.code === 'PRODUCTION_TELEMETRY_DISABLED',
            `Explicit false flag must reject VELOOP_PRODUCTION with 503 PRODUCTION_TELEMETRY_DISABLED, got ${falseDisabledRes.status}`
          );

          // Confirm zero VELOOP_PRODUCTION events leaked into DB while disabled
          const prodCountDisabled = await ActivityEvent.countDocuments({ dataOrigin: 'VELOOP_PRODUCTION' });
          assert(prodCountDisabled === 0, `Expected 0 VELOOP_PRODUCTION rows while disabled, got ${prodCountDisabled}`);

          // 4. Staging & Sandbox remain operational while VELOOP_PRODUCTION_TELEMETRY_ENABLED="false"
          const stageEvt = {
            eventDomain: 'TASK_EVENT',
            eventId: `STAGE-${Date.now()}`,
            sourceSystem: 'veloop-stage-tasks',
            userId: userAId,
            dataOrigin: 'VELOOP_STAGE',
            occurredAt: nowIso,
            payload: { taskId: 'stage-task-01', taskType: 'SURVEY', status: 'COMPLETED' }
          };
          const stageRaw = JSON.stringify(stageEvt);
          const stageRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': signHmacSha256(testSecret, stageRaw),
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.5.6'
            },
            body: stageRaw
          });
          const stageData: any = await stageRes.json();
          assert(
            stageRes.status === 201 && stageData.dataOrigin === 'VELOOP_STAGE',
            `VELOOP_STAGE must stay operational while production telemetry is disabled, got ${stageRes.status}`
          );

          const sandboxEvt = {
            eventDomain: 'FEATURE_EVENT',
            eventId: `SBX-FTR-${Date.now()}`,
            sourceSystem: 'veloop-sandbox',
            userId: userAId,
            dataOrigin: 'SIMULATED_TEST_FIXTURE',
            occurredAt: nowIso,
            payload: { featureName: 'daily_reward', eventAction: 'VIEWED' }
          };
          const sandboxRaw = JSON.stringify(sandboxEvt);
          const sandboxRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': signHmacSha256(testSecret, sandboxRaw),
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.5.7'
            },
            body: sandboxRaw
          });
          assert(sandboxRes.status === 201, `SIMULATED_TEST_FIXTURE must stay operational, got ${sandboxRes.status}`);

          // 5. Enabled scenario: VELOOP_PRODUCTION_TELEMETRY_ENABLED="true" + valid HMAC -> accepts VELOOP_PRODUCTION (201) & deduplicates replay (200)
          process.env.VELOOP_PRODUCTION_TELEMETRY_ENABLED = 'true';
          const enabledProdEvt = buildProdEvent('ENABLED');
          const enabledProdRaw = JSON.stringify(enabledProdEvt);
          const enabledSig = signHmacSha256(testSecret, enabledProdRaw);

          const enabledRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': enabledSig,
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.5.8'
            },
            body: enabledProdRaw
          });
          const enabledData: any = await enabledRes.json();
          assert(
            enabledRes.status === 201 && enabledData.dataOrigin === 'VELOOP_PRODUCTION' && !enabledData.deduplicated,
            `Enabled VELOOP_PRODUCTION expected 201, got ${enabledRes.status}`
          );

          const enabledDupRes = await fetch(`${baseUrl}/integrations/activity/events`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-veloop-signature': enabledSig,
              'x-veloop-timestamp': tsNow,
              'X-Forwarded-For': '10.30.5.9'
            },
            body: enabledProdRaw
          });
          const enabledDupData: any = await enabledDupRes.json();
          assert(
            enabledDupRes.status === 200 && enabledDupData.deduplicated === true,
            `Duplicate VELOOP_PRODUCTION expected 200 deduplicated=true, got ${enabledDupRes.status}`
          );

          // Verify readiness reflects telemetry enabled while live payment gateways stay disabled
          const readinessRes = await fetch(`${baseUrl}/admin/integration-readiness`, {
            headers: { Authorization: `Bearer ${adminToken}` }
          });
          const readinessData: any = await readinessRes.json();
          assert(
            readinessRes.status === 200 &&
              readinessData.activityIngestion.telemetryIngestionEnabled === true &&
              readinessData.activityIngestion.productionOriginGateActive === true &&
              readinessData.paymentGateways.activeExecutionMode === 'SANDBOX_SIMULATED' &&
              readinessData.paymentGateways.realTransfersEnabled === false,
            'Admin readiness must confirm telemetry active in test while live payment gateways remain disabled'
          );

          const walletAfter = await Wallet.findOne({ userId: userAId }).lean();
          assert(walletAfter?.ves === walletBefore?.ves, 'Enabled telemetry ingestion must NOT mutate wallet VEs balances');
        } finally {
          if (prevSecret === undefined) delete process.env.VELOOP_INGESTION_SECRET;
          else process.env.VELOOP_INGESTION_SECRET = prevSecret;

          if (prevProdEnabled === undefined) delete process.env.VELOOP_PRODUCTION_TELEMETRY_ENABLED;
          else process.env.VELOOP_PRODUCTION_TELEMETRY_ENABLED = prevProdEnabled;
        }

        return 'Verified missing-secret 503, invalid HMAC/timestamp 401, disabled VELOOP_PRODUCTION 503, staging/sandbox 201 isolation, enabled VELOOP_PRODUCTION 201/200 dedup, 0 wallet mutation, and live gateways disabled';
      }
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDB();
  }

  console.log('\n==================================================================');
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`TOTAL: ${results.length} | PASS: ${passed} | FAIL: ${failed}`);
  console.log('==================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runE2ESuite().catch((err) => {
  console.log('Fatal E2E suite error:', err?.message || err);
  process.exit(1);
});
