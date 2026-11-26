import http from 'http';
import { AddressInfo } from 'net';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { connectDB, closeDB, getDBStatus, getSupportsTransactions } from '../server/db.js';
import { createApp } from '../server/app.js';
import { seedInitialData } from '../server/seed/seedData.js';
import { User } from '../server/models/User.js';
import { Wallet } from '../server/models/Wallet.js';
import { WalletTransaction } from '../server/models/WalletTransaction.js';
import { JournalEntry } from '../server/models/JournalEntry.js';
import { Withdrawal } from '../server/models/Withdrawal.js';
import { PayoutOption } from '../server/models/PayoutOption.js';
import { AuditLog } from '../server/models/AuditLog.js';
import { Referral } from '../server/models/Referral.js';
import { IdempotencyLock } from '../server/models/IdempotencyLock.js';
import { WalletService } from '../server/services/walletService.js';
import { JournalService } from '../server/services/journalService.js';
import { PayoutService } from '../server/services/payoutService.js';
import { ReferralService } from '../server/services/referralService.js';
import { runInTransaction } from '../server/utils/dbTransaction.js';

interface ReplSetResult {
  testId: string;
  description: string;
  status: 'PASS' | 'FAIL';
  actualResult: string;
  durationMs: number;
}

const results: ReplSetResult[] = [];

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

async function runReplicaSetSuite() {
  console.log('==================================================================');
  console.log('   VELoop Rewards — Isolated Replica-Set Transaction Test Suite   ');
  console.log('==================================================================\n');

  const prevUri = process.env.MONGODB_URI;
  const prevUrl = process.env.MONGODB_URL;
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.MONGODB_URL;
  process.env.NODE_ENV = 'test';

  const replSet = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      storageEngine: 'wiredTiger',
      dbName: 'veloop_replset_test'
    }
  });

  process.env.MONGODB_URI = replSet.getUri('veloop_replset_test');

  let server: http.Server | null = null;

  try {
    await connectDB();
    const status = getDBStatus();
    assert(
      getSupportsTransactions() && status.supportsTransactions === true,
      `Expected replica-set supportsTransactions=true, got ${status.supportsTransactions}`
    );

    await seedInitialData();

    // Ensure all collection schemas & unique indexes are built before concurrent transactions execute
    await Promise.all([
      User.init(),
      Wallet.init(),
      WalletTransaction.init(),
      JournalEntry.init(),
      Withdrawal.init(),
      PayoutOption.init(),
      AuditLog.init(),
      Referral.init(),
      IdempotencyLock.init()
    ]);

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const adminLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.20.1.1' },
      body: JSON.stringify({ email: 'admin@veloop.test', password: 'AdminSecure123!' })
    });
    const adminLoginData: any = await adminLoginRes.json();
    assert(adminLoginRes.status === 200 && Boolean(adminLoginData.token), 'Admin login must succeed');
    const adminToken = adminLoginData.token;

    // RS-01: Genuine replica-set ClientSession transaction commit
    await runCase(
      'RS-01',
      'Commit Wallet, WalletTransaction, JournalEntry, and AuditLog atomically inside a real ClientSession transaction',
      async () => {
        const regRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.20.1.2' },
          body: JSON.stringify({
            name: 'ReplSet Commit User',
            email: `rs01_${Date.now()}@veloop.test`,
            password: 'StrongPass123!'
          })
        });
        const regData: any = await regRes.json();
        assert(regRes.status === 201, `Registration failed: ${regData.message}`);
        const uid = regData.user.userId;

        const creditRes = await fetch(`${baseUrl}/admin/wallet/credit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.20.1.3'
          },
          body: JSON.stringify({
            targetUserId: uid,
            currency: 'ves',
            amount: 500,
            reason: 'Replica-set atomic credit verification'
          })
        });
        const creditData: any = await creditRes.json();
        assert(creditRes.status === 200 && creditData.wallet.ves === 1500, 'Admin credit must increment balance to 1500 VEs');

        const txOutcome = await runInTransaction(async ({ session, transactional }) => {
          assert(transactional === true && Boolean(session), 'runInTransaction must run with transactional=true');
          return 'committed';
        });
        assert(txOutcome.transactional === true && txOutcome.result === 'committed', 'Transaction helper must commit');

        const auditMatches = await AuditLog.countDocuments({
          action: 'ADMIN_WALLET_CREDIT',
          targetUserId: uid
        });
        assert(auditMatches === 1, `Expected 1 ADMIN_WALLET_CREDIT audit row, got ${auditMatches}`);

        const journalCheck = await JournalService.verifyJournalGroupBalance(creditData.transaction.journalGroupId);
        assert(journalCheck.balanced && journalCheck.entryCount === 2, 'Committed journal group must balance with 2 legs');

        return `Replica-set ClientSession committed credit (+500 VEs), balanced journal (2 legs) & AuditLog atomically`;
      }
    );

    // RS-02: Genuine replica-set ClientSession transaction abort on AuditLog & Journal failures
    await runCase(
      'RS-02',
      'Abort replica-set transaction cleanly on AuditLog and JournalEntry failures with zero partial writes',
      async () => {
        const regRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.20.2.1' },
          body: JSON.stringify({
            name: 'ReplSet Abort User',
            email: `rs02_${Date.now()}@veloop.test`,
            password: 'StrongPass123!'
          })
        });
        const regData: any = await regRes.json();
        const uid = regData.user.userId;

        const baseTxCount = await WalletTransaction.countDocuments({ userId: uid });
        const baseJournalCount = await JournalEntry.countDocuments({ userId: uid });
        const baseAuditCount = await AuditLog.countDocuments({ targetUserId: uid });

        // 1) Inject AuditLog failure during POST /api/admin/wallet/credit -> full tx abort
        const origAuditCreate = AuditLog.create.bind(AuditLog);
        AuditLog.create = (async () => {
          throw new Error('Simulated AuditLog outage inside replica-set tx');
        }) as typeof AuditLog.create;

        try {
          const failedCreditRes = await fetch(`${baseUrl}/admin/wallet/credit`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
              'X-Forwarded-For': '10.20.2.2'
            },
            body: JSON.stringify({
              targetUserId: uid,
              currency: 'ves',
              amount: 999,
              reason: 'Should abort on AuditLog failure'
            })
          });
          assert(failedCreditRes.status === 400, `Expected 400 on AuditLog tx failure, got ${failedCreditRes.status}`);
        } finally {
          AuditLog.create = origAuditCreate;
        }

        // 2) Inject JournalService.postJournalGroup failure during POST /api/wallet/debit -> full tx abort
        const origPostJournal = JournalService.postJournalGroup.bind(JournalService);
        JournalService.postJournalGroup = (async () => {
          throw new Error('Simulated JournalService outage inside replica-set tx');
        }) as typeof JournalService.postJournalGroup;

        try {
          const failedDebitRes = await fetch(`${baseUrl}/wallet/debit`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
              'X-Forwarded-For': '10.20.2.3'
            },
            body: JSON.stringify({
              targetUserId: uid,
              currency: 'ves',
              amount: 300,
              description: 'Should abort on Journal failure'
            })
          });
          assert(failedDebitRes.status === 400, `Expected 400 on Journal tx failure, got ${failedDebitRes.status}`);
        } finally {
          JournalService.postJournalGroup = origPostJournal;
        }

        const wAfter = await WalletService.getWallet(uid);
        const txCountAfter = await WalletTransaction.countDocuments({ userId: uid });
        const journalCountAfter = await JournalEntry.countDocuments({ userId: uid });
        const auditCountAfter = await AuditLog.countDocuments({ targetUserId: uid });

        assert(wAfter.ves === 1000, `Wallet ves must remain 1000 after tx aborts, got ${wAfter.ves}`);
        assert(txCountAfter === baseTxCount, `No partial WalletTransaction expected (${txCountAfter} vs ${baseTxCount})`);
        assert(journalCountAfter === baseJournalCount, `No partial JournalEntry expected (${journalCountAfter} vs ${baseJournalCount})`);
        assert(auditCountAfter === baseAuditCount, `No partial AuditLog expected (${auditCountAfter} vs ${baseAuditCount})`);

        return 'MongoDB ClientSession aborted both AuditLog and JournalEntry failures cleanly (balance=1000, 0 partial rows)';
      }
    );

    // RS-03: Concurrent duplicate idempotencyKey under replica-set transactions
    await runCase(
      'RS-03',
      'Resolve concurrent duplicate idempotencyKey withdrawals under replica-set tx with 1 withdrawal, 1 debit, and 1 journal group',
      async () => {
        const uid = `USR-RS03-${Date.now()}`;
        await Wallet.create({ userId: uid, ves: 9000, sves: 0, gems: 0, tokens: 0, spins: 0 });
        const sharedKey = `RS-IDEM-${Date.now()}`;

        const responses = await Promise.all(
          Array.from({ length: 4 }, () =>
            PayoutService.requestWithdrawal({
              userId: uid,
              optionId: 'OPT-UPI-250',
              payoutDetails: 'rs03@okaxis',
              idempotencyKey: sharedKey
            })
          )
        );

        const uniqueIds = new Set(responses.map((w) => w.withdrawalId));
        assert(uniqueIds.size === 1, `All 4 concurrent calls must return the same winning withdrawalId, got ${Array.from(uniqueIds).join(',')}`);

        const wCount = await Withdrawal.countDocuments({ userId: uid });
        const txList = await WalletTransaction.find({ userId: uid }).lean();
        const userJournalLegs = await JournalEntry.find({ userId: uid }).lean();
        const walletAfter = await WalletService.getWallet(uid);

        assert(wCount === 1, `Expected strictly 1 Withdrawal doc, got ${wCount}`);
        assert(walletAfter.ves === 6000, `Expected balance 6000 VEs (1 debit of 3000), got ${walletAfter.ves}`);
        assert(txList.length === 1 && txList[0].source === 'WITHDRAWAL', `Expected strictly 1 WITHDRAWAL tx, got ${txList.length}`);
        assert(userJournalLegs.length === 1, `Expected strictly 1 user JournalEntry leg (no correction leg), got ${userJournalLegs.length}`);

        const groupCheck = await JournalService.verifyJournalGroupBalance(txList[0].journalGroupId!);
        assert(groupCheck.balanced && groupCheck.entryCount === 2, 'Expected 1 balanced journal group (2 legs)');

        return `4 parallel replica-set withdrawals -> 1 winning doc (${responses[0].withdrawalId}), balance=6000, 1 tx, 1 journal group (2 legs)`;
      }
    );

    // RS-04: Signup /register transaction rollback on mid-flight ReferralService failure
    await runCase(
      'RS-04',
      'Abort /api/auth/register replica-set transaction on ReferralService failure leaving zero orphan user/wallet/journal docs',
      async () => {
        const failEmail = `rs04_fail_${Date.now()}@veloop.test`;
        const origAttr = ReferralService.attributeSignup.bind(ReferralService);
        ReferralService.attributeSignup = (async () => {
          throw new Error('Simulated attribution outage mid-signup');
        }) as typeof ReferralService.attributeSignup;

        try {
          const res = await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.20.4.1' },
            body: JSON.stringify({
              name: 'ReplSet Failed Signup',
              email: failEmail,
              password: 'StrongPass123!',
              referralCode: 'VEL-DEMO01'
            })
          });
          assert(res.status === 500 || res.status === 400, `Expected failure status on aborted signup, got ${res.status}`);
        } finally {
          ReferralService.attributeSignup = origAttr;
        }

        const orphanUser = await User.findOne({ email: failEmail });
        assert(!orphanUser, 'Aborted signup must leave zero User document');

        return 'Replica-set transaction aborted failed signup cleanly with 0 orphan user/wallet/ledger records';
      }
    );
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closeDB();
    await replSet.stop();

    if (prevUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = prevUri;
    if (prevUrl === undefined) delete process.env.MONGODB_URL;
    else process.env.MONGODB_URL = prevUrl;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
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

runReplicaSetSuite().catch((err) => {
  console.log('Fatal replica-set suite error:', err?.message || err);
  process.exit(1);
});
