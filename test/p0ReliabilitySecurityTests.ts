import http from 'http';
import { AddressInfo } from 'net';
import fs from 'fs';
import path from 'path';
import { connectDB, closeDB } from '../server/db.js';
import { createApp } from '../server/app.js';
import { seedInitialData } from '../server/seed/seedData.js';
import { User } from '../server/models/User.js';
import { Wallet } from '../server/models/Wallet.js';
import { WalletTransaction } from '../server/models/WalletTransaction.js';
import { Withdrawal } from '../server/models/Withdrawal.js';
import { PayoutOption } from '../server/models/PayoutOption.js';
import { JournalEntry } from '../server/models/JournalEntry.js';
import { AuditLog } from '../server/models/AuditLog.js';
import { WalletService } from '../server/services/walletService.js';
import { JournalService } from '../server/services/journalService.js';
import { PayoutService } from '../server/services/payoutService.js';
import { runInTransaction } from '../server/utils/dbTransaction.js';
import { runLegacyMigration } from '../server/scripts/migrateLegacyAtlas.js';
import { buildCsvContent } from '../src/utils/csvExport.js';

interface P0TestResult {
  testId: string;
  description: string;
  status: 'PASS' | 'FAIL';
  actualResult: string;
  durationMs: number;
}

const results: P0TestResult[] = [];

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

async function runP0Suite() {
  console.log('==================================================================');
  console.log('    VELoop Rewards — Phase P0 Ledger, DB & Security Test Suite   ');
  console.log('==================================================================\n');

  await connectDB();
  await seedInitialData();

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  let adminToken = '';

  try {
    const adminLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.1.1' },
      body: JSON.stringify({ email: 'admin@veloop.test', password: 'AdminSecure123!' })
    });
    const adminLoginData: any = await adminLoginRes.json();
    assert(adminLoginRes.status === 200 && Boolean(adminLoginData.token), 'Admin login must succeed');
    adminToken = adminLoginData.token;

    // P0-01: Double-entry journal group balance enforcement & seeded parity
    await runCase(
      'P0-01',
      'Enforce balanced per-currency DEBIT/CREDIT journal legs and reject unbalanced postings',
      async () => {
        const seededTxs = await WalletTransaction.find({ userId: 'USR-DEMO-001' }).lean();
        assert(seededTxs.length === 10, `Expected 10 seeded txs, got ${seededTxs.length}`);

        for (const tx of seededTxs) {
          assert(Boolean(tx.journalGroupId), `Seeded tx ${tx.transactionId} missing journalGroupId`);
          const check = await JournalService.verifyJournalGroupBalance(tx.journalGroupId!);
          assert(
            check.balanced && check.entryCount === 2,
            `Seeded journal group ${tx.journalGroupId} unbalanced or incomplete`
          );
        }

        let unbalancedBlocked = false;
        try {
          await JournalService.postJournalGroup([
            {
              accountId: 'USER:TEST',
              accountType: 'USER_WALLET',
              userId: 'TEST',
              currency: 'ves',
              side: 'CREDIT',
              amount: 500,
              source: 'BONUS',
              description: 'Unbalanced credit'
            },
            {
              accountId: 'PLATFORM:REWARD_ISSUANCE',
              accountType: 'PLATFORM_ISSUANCE',
              currency: 'ves',
              side: 'DEBIT',
              amount: 400,
              source: 'BONUS',
              description: 'Mismatched debit'
            }
          ]);
        } catch {
          unbalancedBlocked = true;
        }
        assert(unbalancedBlocked, 'Unbalanced journal posting must be rejected');

        return `Verified all 10 seeded journal groups balanced (20 legs) & unbalanced posting rejected`;
      }
    );

    // P0-02: Password strength & signup starter bonus ledger + balanced journals + KPI-31 zero drift
    await runCase(
      'P0-02',
      'Enforce 8+ char password policy and record starter signup balances with balanced double-entry ledger/journals',
      async () => {
        const weakRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.2.1' },
          body: JSON.stringify({
            name: 'Weak Pass User',
            email: `p002_weak_${Date.now()}@veloop.test`,
            password: 'weak'
          })
        });
        assert(weakRes.status === 400, `Weak password must be rejected with 400, got ${weakRes.status}`);

        const signupEmail = `p002_ok_${Date.now()}@veloop.test`;
        const regRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.2.2' },
          body: JSON.stringify({
            name: 'Starter Ledger User',
            email: signupEmail,
            password: 'StrongPass123!'
          })
        });
        const regData: any = await regRes.json();
        assert(regRes.status === 201, `Valid registration failed: ${regData.message}`);

        const uid = regData.user.userId;
        const starterTxs = await WalletTransaction.find({ userId: uid }).lean();
        assert(starterTxs.length === 4, `Expected 4 starter BONUS txns (ves/gems/tokens/spins), got ${starterTxs.length}`);

        for (const tx of starterTxs) {
          assert(tx.source === 'BONUS' && tx.type === 'CREDIT', 'Starter rows must be BONUS CREDIT');
          assert(Boolean(tx.journalGroupId), 'Starter tx must link to journalGroupId');
          const check = await JournalService.verifyJournalGroupBalance(tx.journalGroupId!);
          assert(check.balanced, `Starter journal group ${tx.journalGroupId} must balance`);
        }

        const anRes = await fetch(`${baseUrl}/admin/analytics`, {
          headers: { Authorization: `Bearer ${adminToken}`, 'X-Forwarded-For': '10.10.1.1' }
        });
        const anData: any = await anRes.json();
        assert(
          anRes.status === 200 && anData.kpis.walletReconciliationDiscrepanciesCount === 0,
          `KPI-31 must remain 0 discrepancies after signup, got ${anData.kpis?.walletReconciliationDiscrepanciesCount}`
        );

        return `Weak pass rejected (400); new user ${uid} created with 4 starter ledger rows + 4 balanced journal groups; KPI-31 diff=0`;
      }
    );

    // P0-03: Concurrent wallet upsert, concurrent claim-daily cooldown lock, and Fortune Wheel failure refund
    await runCase(
      'P0-03',
      'Serialize concurrent WalletService.getWallet upserts, block parallel claim-daily races, and refund spins on mid-flight credit error',
      async () => {
        const upsertUid = `USR-UPSERT-${Date.now()}`;
        const wallets = await Promise.all(
          Array.from({ length: 10 }, () => WalletService.getWallet(upsertUid))
        );
        const walletCount = await Wallet.countDocuments({ userId: upsertUid });
        assert(walletCount === 1 && wallets.every((w) => w.userId === upsertUid), 'Concurrent upserts must yield strictly 1 wallet');

        // Register a fresh user for claim-daily & spin concurrency verification
        const racerRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.3.1' },
          body: JSON.stringify({
            name: 'Race Tester',
            email: `p003_racer_${Date.now()}@veloop.test`,
            password: 'StrongPass123!'
          })
        });
        const racerData: any = await racerRes.json();
        const racerToken = racerData.token;
        const racerId = racerData.user.userId;

        const claimResponses = await Promise.all(
          Array.from({ length: 5 }, (_, idx) =>
            fetch(`${baseUrl}/wallet/claim-daily`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${racerToken}`,
                'X-Forwarded-For': `10.10.3.${10 + idx}`
              }
            })
          )
        );
        const okClaims = claimResponses.filter((r) => r.status === 200).length;
        const blockedClaims = claimResponses.filter((r) => r.status === 400).length;
        assert(
          okClaims === 1 && blockedClaims === 4,
          `Expected strictly 1 win & 4 cooldown blocks across 5 concurrent claims, got [${okClaims} win, ${blockedClaims} blocked]`
        );

        const walletAfterClaim = await WalletService.getWallet(racerId);
        assert(
          walletAfterClaim.ves === 1250 && walletAfterClaim.spins === 3,
          `Expected 1250 ves & 3 spins after single claim, got ${walletAfterClaim.ves} ves & ${walletAfterClaim.spins} spins`
        );

        // Simulate Fortune Wheel prize-credit failure rollback via WalletService override
        const origCredit = WalletService.creditWallet.bind(WalletService);
        let injectedFailure = false;
        WalletService.creditWallet = (async (params: any) => {
          if (params.source === 'GAME_REWARD' && params.referenceType === 'FORTUNE_WHEEL' && !injectedFailure) {
            injectedFailure = true;
            throw new Error('Simulated prize ledger outage');
          }
          return origCredit(params);
        }) as typeof WalletService.creditWallet;

        try {
          const failedSpinRes = await fetch(`${baseUrl}/wallet/spin`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${racerToken}`, 'X-Forwarded-For': '10.10.3.99' }
          });
          assert(failedSpinRes.status === 400, `Expected 400 when spin credit throws, got ${failedSpinRes.status}`);
        } finally {
          WalletService.creditWallet = origCredit;
        }

        const walletAfterFailedSpin = await WalletService.getWallet(racerId);
        assert(
          walletAfterFailedSpin.spins === 3,
          `Spin must be refunded back to 3 on prize credit failure, got ${walletAfterFailedSpin.spins}`
        );

        return '10 parallel getWallet upserts -> 1 doc; 5 parallel daily claims -> 1 win / 4 blocked; failed spin refunded cleanly';
      }
    );

    // P0-04: Wallet summary fallback to 0 & PROCESSING withdrawals included in pendingWithdrawals
    await runCase(
      'P0-04',
      'Return 0 totalEarnedVes when credit ledger is empty and include PROCESSING withdrawals in /api/wallet/summary',
      async () => {
        const regRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.4.1' },
          body: JSON.stringify({
            name: 'Summary Checker',
            email: `p004_sum_${Date.now()}@veloop.test`,
            password: 'StrongPass123!'
          })
        });
        const regData: any = await regRes.json();
        const token = regData.token;
        const uid = regData.user.userId;

        // Clear credits for this isolated test user while keeping nonzero ves balance -> must return 0 instead of wallet.ves
        await WalletTransaction.deleteMany({ userId: uid });
        await Wallet.updateOne({ userId: uid }, { $set: { ves: 7000 } });

        const wdl = await PayoutService.requestWithdrawal({
          userId: uid,
          optionId: 'OPT-UPI-250',
          payoutDetails: 'p004@okaxis'
        });
        await Withdrawal.updateOne({ withdrawalId: wdl.withdrawalId }, { $set: { status: 'PROCESSING' } });

        const sumRes = await fetch(`${baseUrl}/wallet/summary`, {
          headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': '10.10.4.2' }
        });
        const sumData: any = await sumRes.json();
        assert(sumRes.status === 200 && sumData.success, 'Wallet summary must return 200');
        assert(
          sumData.summary.totalEarnedVes === 0,
          `Empty credit ledger must return totalEarnedVes=0 (not wallet.ves), got ${sumData.summary.totalEarnedVes}`
        );
        assert(
          sumData.summary.pendingWithdrawals.count === 1 &&
            sumData.summary.pendingWithdrawals.currencyAmount === 3000,
          `PROCESSING withdrawal must be counted in pendingWithdrawals, got ${JSON.stringify(sumData.summary.pendingWithdrawals)}`
        );

        return 'Empty credit ledger reported totalEarnedVes=0; PROCESSING withdrawal counted (1 / 3000 VEs)';
      }
    );

    // P0-05: Transaction helper & multi-document failure rollback reliability
    await runCase(
      'P0-05',
      'Verify runInTransaction and rollback speculative withdrawal debits on non-duplicate DB failure',
      async () => {
        const uid = `USR-P005-${Date.now()}`;
        await Wallet.create({ userId: uid, ves: 5000, sves: 0, gems: 0, tokens: 0, spins: 0 });

        let txOutcome = 0;
        const { result } = await runInTransaction(async () => {
          txOutcome = 42;
          return txOutcome;
        });
        assert(result === 42, 'runInTransaction helper must return callback value');

        // Simulate failure inside Withdrawal.create (non-11000) after WalletService.debitWallet
        const origCreate = Withdrawal.create.bind(Withdrawal);
        Withdrawal.create = (async () => {
          throw new Error('Simulated Withdrawal collection failure');
        }) as typeof Withdrawal.create;

        let failed = false;
        try {
          await PayoutService.requestWithdrawal({
            userId: uid,
            optionId: 'OPT-UPI-250',
            payoutDetails: 'p005@okaxis'
          });
        } catch {
          failed = true;
        } finally {
          Withdrawal.create = origCreate;
        }

        assert(failed, 'Failed withdrawal create must throw');
        const wAfter = await WalletService.getWallet(uid);
        assert(wAfter.ves === 5000, `Speculative 3000 VE debit must roll back to 5000 VEs, got ${wAfter.ves}`);

        return 'runInTransaction executed cleanly; simulated non-11000 Withdrawal.create failure rolled balance back to 5000 VEs';
      }
    );

    // P0-06: Production client build credential removal & disabled /api/auth/demo-login in production
    await runCase(
      'P0-06',
      'Verify zero hardcoded demo passwords in client source and block /api/auth/demo-login in NODE_ENV=production',
      async () => {
        const authContextSrc = fs.readFileSync(path.resolve('src/context/AuthContext.tsx'), 'utf8');
        const loginPageSrc = fs.readFileSync(path.resolve('src/pages/LoginPage.tsx'), 'utf8');
        const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
        assert(
          !authContextSrc.includes('AdminSecure123!') &&
            !authContextSrc.includes('Password123!') &&
            !loginPageSrc.includes('AdminSecure123!') &&
            !loginPageSrc.includes('Password123!') &&
            !appSrc.includes('admin@veloop.test') &&
            !appSrc.includes('demo@veloop.test'),
          'Frontend source must not embed demo passwords or admin@veloop.test'
        );

        const distAssetsDir = path.resolve('dist/assets');
        if (fs.existsSync(distAssetsDir)) {
          const jsFiles = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.js'));
          for (const file of jsFiles) {
            const bundle = fs.readFileSync(path.join(distAssetsDir, file), 'utf8');
            const forbidden = [
              'AdminSecure123!',
              'Password123!',
              'admin@veloop.test',
              'demo@veloop.test',
              '/auth/demo-login',
              '1-Click Demo Login'
            ];
            for (const marker of forbidden) {
              assert(!bundle.includes(marker), `Production bundle ${file} must not contain "${marker}"`);
            }
          }
        }

        const devDemoRes = await fetch(`${baseUrl}/auth/demo-login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.6.1' },
          body: JSON.stringify({ role: 'user' })
        });
        assert(devDemoRes.status === 200, `Dev demo-login should succeed in test env, got ${devDemoRes.status}`);

        // Test ALLOW_DEMO_LOGIN=false directly against the full HTTP app (returns 403)
        const prevAllowDemo = process.env.ALLOW_DEMO_LOGIN;
        try {
          process.env.ALLOW_DEMO_LOGIN = 'false';
          const disabledRes = await fetch(`${baseUrl}/auth/demo-login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.6.2' },
            body: JSON.stringify({ role: 'admin' })
          });
          assert(disabledRes.status === 403, `ALLOW_DEMO_LOGIN=false must return 403, got ${disabledRes.status}`);
        } finally {
          if (prevAllowDemo === undefined) {
            delete process.env.ALLOW_DEMO_LOGIN;
          } else {
            process.env.ALLOW_DEMO_LOGIN = prevAllowDemo;
          }
        }

        // Test NODE_ENV=production directly against authRoutes router (without app.ts's embedded-DB 503 guard)
        const expressMod = (await import('express')).default;
        const authRouterMod = (await import('../server/routes/authRoutes.js')).default;
        const isolatedApp = expressMod();
        isolatedApp.use(expressMod.json());
        isolatedApp.use('/api/auth', authRouterMod);
        const isolatedSrv = http.createServer(isolatedApp);
        await new Promise<void>((resolve) => isolatedSrv.listen(0, '127.0.0.1', resolve));
        const isoPort = (isolatedSrv.address() as AddressInfo).port;

        const prevEnv = process.env.NODE_ENV;
        try {
          process.env.NODE_ENV = 'production';
          const prodDemoRes = await fetch(`http://127.0.0.1:${isoPort}/api/auth/demo-login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.6.3' },
            body: JSON.stringify({ role: 'admin' })
          });
          assert(prodDemoRes.status === 403, `Production demo-login must return 403, got ${prodDemoRes.status}`);
        } finally {
          process.env.NODE_ENV = prevEnv;
          await new Promise<void>((resolve) => isolatedSrv.close(() => resolve()));
        }

        return 'Client auth files free of hardcoded passwords; /api/auth/demo-login verified blocked (403) in NODE_ENV=production & ALLOW_DEMO_LOGIN=false';
      }
    );

    // P0-07: Token revocation (/logout + /change-password), failed-login lockout & admin user status management
    await runCase(
      'P0-07',
      'Enforce JWT revocation on logout/status-lock, failed-login temporary lockout (423), and PATCH /api/admin/users/:id/status',
      async () => {
        const email = `p007_${Date.now()}@veloop.test`;
        const regRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.7.1' },
          body: JSON.stringify({
            name: 'Security Target',
            email,
            password: 'StrongPass123!'
          })
        });
        const regData: any = await regRes.json();
        const targetId = regData.user.userId;
        const token1 = regData.token;

        // 1) Server-side logout revokes token1 immediately
        const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token1}`, 'X-Forwarded-For': '10.10.7.2' }
        });
        assert(logoutRes.status === 200, `Logout must return 200, got ${logoutRes.status}`);

        const staleRes = await fetch(`${baseUrl}/wallet`, {
          headers: { Authorization: `Bearer ${token1}`, 'X-Forwarded-For': '10.10.7.3' }
        });
        assert(staleRes.status === 401, `Revoked token after logout must return 401, got ${staleRes.status}`);

        // 2) Re-login yields fresh token2, then admin locks user -> revokes token2 + blocks login (403)
        const login2Res = await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.7.4' },
          body: JSON.stringify({ email, password: 'StrongPass123!' })
        });
        const login2Data: any = await login2Res.json();
        assert(login2Res.status === 200, 'Re-login after logout must succeed');
        const token2 = login2Data.token;

        // Self-lock protection check
        const selfLockRes = await fetch(`${baseUrl}/admin/users/ADM-VELOOP-999/status`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.10.1.1'
          },
          body: JSON.stringify({ accountStatus: 'locked' })
        });
        assert(selfLockRes.status === 400, `Admin self-lock must return 400, got ${selfLockRes.status}`);

        const lockRes = await fetch(`${baseUrl}/admin/users/${targetId}/status`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.10.1.1'
          },
          body: JSON.stringify({ accountStatus: 'locked', reason: 'P0 compliance verification' })
        });
        assert(lockRes.status === 200, `Admin lock status update failed: ${lockRes.status}`);

        const revokedOnLockRes = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${token2}`, 'X-Forwarded-For': '10.10.7.5' }
        });
        assert(revokedOnLockRes.status === 401, `Token must be revoked on status lock (401), got ${revokedOnLockRes.status}`);

        const lockedLoginRes = await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.7.6' },
          body: JSON.stringify({ email, password: 'StrongPass123!' })
        });
        assert(lockedLoginRes.status === 403, `Locked account login must return 403, got ${lockedLoginRes.status}`);

        // Reactivate account -> verify 5-failure temporary brute-force lockout (423)
        const reactivateRes = await fetch(`${baseUrl}/admin/users/${targetId}/status`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.10.1.1'
          },
          body: JSON.stringify({ accountStatus: 'active' })
        });
        assert(reactivateRes.status === 200, 'Reactivate failed');

        for (let i = 0; i < 4; i++) {
          const r = await fetch(`${baseUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.7.20' },
            body: JSON.stringify({ email, password: 'WrongPassword1!' })
          });
          assert(r.status === 401, `Attempt ${i + 1} expected 401, got ${r.status}`);
        }
        const fifthFail = await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.7.20' },
          body: JSON.stringify({ email, password: 'WrongPassword1!' })
        });
        assert(fifthFail.status === 423, `5th failed login must lock temporarily with 423, got ${fifthFail.status}`);

        // 3) Change-password revokes existing token immediately and accepts new password
        const cpUserEmail = `p007_cp_${Date.now()}@veloop.test`;
        const cpRegRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.7.30' },
          body: JSON.stringify({
            name: 'Change Pass Target',
            email: cpUserEmail,
            password: 'StrongPass123!'
          })
        });
        const cpRegData: any = await cpRegRes.json();
        assert(cpRegRes.status === 201, 'Change-password test user signup failed');
        const oldCpToken = cpRegData.token;

        const changePassRes = await fetch(`${baseUrl}/auth/change-password`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${oldCpToken}`,
            'X-Forwarded-For': '10.10.7.31'
          },
          body: JSON.stringify({
            currentPassword: 'StrongPass123!',
            newPassword: 'UpdatedPass456!'
          })
        });
        const changePassData: any = await changePassRes.json();
        assert(
          changePassRes.status === 200 && Boolean(changePassData.token),
          `change-password failed: ${changePassRes.status}`
        );

        const oldCpMeRes = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${oldCpToken}`, 'X-Forwarded-For': '10.10.7.32' }
        });
        assert(oldCpMeRes.status === 401, `Pre-change-password token must return 401, got ${oldCpMeRes.status}`);

        const newCpMeRes = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${changePassData.token}`, 'X-Forwarded-For': '10.10.7.33' }
        });
        assert(newCpMeRes.status === 200, `Rotated token from change-password must work (200), got ${newCpMeRes.status}`);

        return 'Logout/change-password/lock revoked JWTs (401); admin status-lock blocked login (403); 5 wrong passwords -> 423 lockout';
      }
    );

    // P0-08: Rate limit enforcement across referral validation & login + tsx runtime dependency verification
    await runCase(
      'P0-08',
      'Enforce rate limiting on /api/referrals/validate/:code and verify tsx in runtime dependencies',
      async () => {
        const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
        assert(
          Boolean(pkg.dependencies?.tsx) && !pkg.devDependencies?.tsx,
          'tsx must reside in production dependencies rather than devDependencies'
        );

        let hit429 = false;
        for (let i = 0; i < 32; i++) {
          const res = await fetch(`${baseUrl}/referrals/validate/VEL-DEMO01`, {
            headers: { 'X-Forwarded-For': '10.99.99.99' }
          });
          if (res.status === 429) {
            hit429 = true;
            break;
          }
        }
        assert(hit429, 'Referral validation endpoint must return 429 when burst exceeds 30 req/min');

        const auditCount = await AuditLog.countDocuments({ action: 'ADMIN_USER_STATUS_UPDATED' });
        assert(auditCount >= 2, `Expected >= 2 ADMIN_USER_STATUS_UPDATED logs, got ${auditCount}`);

        return 'tsx verified in package.json dependencies; /referrals/validate returned 429 on 31st request; status audit logs recorded';
      }
    );

    // P0-09: Standalone concurrent duplicate idempotencyKey prevention (zero speculative/compensating journals)
    await runCase(
      'P0-09',
      'Serialize concurrent duplicate idempotencyKey withdrawals in standalone mode with 1 withdrawal, 1 debit, and 1 journal group',
      async () => {
        const uid = `USR-P009-${Date.now()}`;
        await Wallet.create({ userId: uid, ves: 9000, sves: 0, gems: 0, tokens: 0, spins: 0 });
        const sharedKey = `P009-RACE-${Date.now()}`;

        const responses = await Promise.all(
          Array.from({ length: 5 }, () =>
            PayoutService.requestWithdrawal({
              userId: uid,
              optionId: 'OPT-UPI-250',
              payoutDetails: 'p009@okaxis',
              idempotencyKey: sharedKey
            })
          )
        );

        const uniqueIds = new Set(responses.map((w) => w.withdrawalId));
        assert(uniqueIds.size === 1, `All 5 concurrent calls must resolve to 1 winning withdrawalId, got ${uniqueIds.size}`);

        const wCount = await Withdrawal.countDocuments({ userId: uid });
        const txs = await WalletTransaction.find({ userId: uid }).lean();
        const userJournalLegs = await JournalEntry.find({ userId: uid }).lean();
        const walletAfter = await WalletService.getWallet(uid);

        assert(wCount === 1, `Expected 1 Withdrawal doc, got ${wCount}`);
        assert(walletAfter.ves === 6000, `Expected 6000 VEs after single 3000 debit, got ${walletAfter.ves}`);
        assert(txs.length === 1 && txs[0].source === 'WITHDRAWAL', `Expected 1 WITHDRAWAL tx (0 CORRECTION rows), got ${txs.length}`);
        assert(userJournalLegs.length === 1, `Expected 1 user JournalEntry leg (no compensating legs), got ${userJournalLegs.length}`);

        const groupCheck = await JournalService.verifyJournalGroupBalance(txs[0].journalGroupId!);
        assert(groupCheck.balanced && groupCheck.entryCount === 2, 'Single withdrawal journal group must have 2 balanced legs');

        // Verify lock releases on pre-creation failure so same key can still be retried validly once funded
        const retryUid = `USR-P009-RETRY-${Date.now()}`;
        await Wallet.create({ userId: retryUid, ves: 100, sves: 0, gems: 0, tokens: 0, spins: 0 });
        const retryKey = `P009-RETRY-${Date.now()}`;
        let failedLowBal = false;
        try {
          await PayoutService.requestWithdrawal({
            userId: retryUid,
            optionId: 'OPT-UPI-250',
            payoutDetails: 'retry@okaxis',
            idempotencyKey: retryKey
          });
        } catch {
          failedLowBal = true;
        }
        assert(failedLowBal, 'Low balance withdrawal must fail');
        await Wallet.updateOne({ userId: retryUid }, { $set: { ves: 4000 } });
        const recovered = await PayoutService.requestWithdrawal({
          userId: retryUid,
          optionId: 'OPT-UPI-250',
          payoutDetails: 'retry@okaxis',
          idempotencyKey: retryKey
        });
        assert(recovered.status === 'PENDING', 'Released idempotencyKey lock after failure must permit valid retry');

        return '5 parallel standalone withdrawals -> 1 doc, 1 debit, 0 CORRECTION rows, 1 journal group (2 legs); failed lock released cleanly';
      }
    );

    // P0-10: Failure-injection tests for ledger and audit failures on wallet & admin credit/debit routes
    await runCase(
      'P0-10',
      'Roll back wallet balance, transactions, and journals on JournalEntry and AuditLog failures in credit/debit routes',
      async () => {
        const regRes = await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.10.10.1' },
          body: JSON.stringify({
            name: 'Failure Injection Target',
            email: `p010_${Date.now()}@veloop.test`,
            password: 'StrongPass123!'
          })
        });
        const regData: any = await regRes.json();
        const uid = regData.user.userId;

        const baseTxs = await WalletTransaction.countDocuments({ userId: uid });
        const baseJournals = await JournalEntry.countDocuments({ userId: uid });
        const baseAudits = await AuditLog.countDocuments({ targetUserId: uid });

        // 1) Inject AuditLog.create failure on POST /api/admin/wallet/credit
        const origAuditCreate = AuditLog.create.bind(AuditLog);
        AuditLog.create = (async () => {
          throw new Error('Simulated AuditLog failure during admin credit');
        }) as typeof AuditLog.create;

        try {
          const r = await fetch(`${baseUrl}/admin/wallet/credit`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
              'X-Forwarded-For': '10.10.10.2'
            },
            body: JSON.stringify({
              targetUserId: uid,
              currency: 'ves',
              amount: 400,
              reason: 'Should roll back on audit failure'
            })
          });
          assert(r.status === 400, `Expected 400 on admin/wallet/credit audit failure, got ${r.status}`);
        } finally {
          AuditLog.create = origAuditCreate;
        }

        // 2) Inject AuditLog.create failure on POST /api/wallet/debit
        AuditLog.create = (async () => {
          throw new Error('Simulated AuditLog failure during wallet debit');
        }) as typeof AuditLog.create;

        try {
          const r = await fetch(`${baseUrl}/wallet/debit`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
              'X-Forwarded-For': '10.10.10.3'
            },
            body: JSON.stringify({
              targetUserId: uid,
              currency: 'ves',
              amount: 200,
              description: 'Should roll back debit on audit failure'
            })
          });
          assert(r.status === 400, `Expected 400 on wallet/debit audit failure, got ${r.status}`);
        } finally {
          AuditLog.create = origAuditCreate;
        }

        // 3) Inject JournalService.postJournalGroup failure on POST /api/wallet/credit
        const origPostJournal = JournalService.postJournalGroup.bind(JournalService);
        JournalService.postJournalGroup = (async () => {
          throw new Error('Simulated JournalService failure during wallet credit');
        }) as typeof JournalService.postJournalGroup;

        try {
          const r = await fetch(`${baseUrl}/wallet/credit`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
              'X-Forwarded-For': '10.10.10.4'
            },
            body: JSON.stringify({
              targetUserId: uid,
              currency: 'ves',
              amount: 750,
              description: 'Should roll back on journal failure'
            })
          });
          assert(r.status === 400, `Expected 400 on wallet/credit journal failure, got ${r.status}`);
        } finally {
          JournalService.postJournalGroup = origPostJournal;
        }

        const wAfter = await WalletService.getWallet(uid);
        const txsAfter = await WalletTransaction.countDocuments({ userId: uid });
        const journalsAfter = await JournalEntry.countDocuments({ userId: uid });
        const auditsAfter = await AuditLog.countDocuments({ targetUserId: uid });

        assert(wAfter.ves === 1000, `Expected wallet ves untouched at 1000 after rollbacks, got ${wAfter.ves}`);
        assert(txsAfter === baseTxs, `Expected ${baseTxs} txs (0 partial), got ${txsAfter}`);
        assert(journalsAfter === baseJournals, `Expected ${baseJournals} journals (0 partial), got ${journalsAfter}`);
        assert(auditsAfter === baseAudits, `Expected ${baseAudits} audits (0 partial), got ${auditsAfter}`);

        return 'Admin/wallet credit & debit routes rolled back cleanly on AuditLog & JournalEntry failure injections (balance=1000, 0 partial docs)';
      }
    );

    // P0-11: CSV formula-injection neutralization & admin payout-options / filtered audit-logs APIs
    await runCase(
      'P0-11',
      'Neutralize spreadsheet formula payloads in CSV export and verify admin all-status payout options & filtered audit logs',
      async () => {
        const csv = buildCsvContent(
          ['Name', 'NetFlow', 'Formula'],
          [
            ['=CMD("calc")', -250, '@SUM(1,1)'],
            ['  +2+2', 100, '\t=HYPERLINK("http://x")'],
            ['-system()', 0, '\r=1+1']
          ]
        );
        const lines = csv.split('\n');
        assert(
          lines[1].startsWith('"\'=CMD(') &&
            lines[1].includes(',-250,') &&
            lines[1].includes('"\'@SUM(1,1)"'),
          `Row 1 formula not neutralized cleanly: ${lines[1]}`
        );
        assert(
          lines[2].startsWith("'  +2+2,100,") && lines[2].includes('"\'\t=HYPERLINK'),
          `Row 2 whitespace/tab formula not neutralized: ${lines[2]}`
        );
        assert(
          lines[3].startsWith("'-system(),0,") && lines[3].includes('"\'\r=1+1"'),
          `Row 3 minus/CR formula not neutralized: ${lines[3]}`
        );

        // Toggle payout option inactive -> /api/payout/options hides it while /api/admin/payout-options retains it
        const toggleOff = await fetch(`${baseUrl}/admin/payout-options/OPT-UPI-1000`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Forwarded-For': '10.10.11.1'
          },
          body: JSON.stringify({ active: false })
        });
        assert(toggleOff.status === 200, `Expected 200 deactivating option, got ${toggleOff.status}`);

        const adminOptsRes = await fetch(`${baseUrl}/admin/payout-options`, {
          headers: { Authorization: `Bearer ${adminToken}`, 'X-Forwarded-For': '10.10.11.2' }
        });
        const adminOptsData: any = await adminOptsRes.json();
        const foundInactive = (adminOptsData.options || []).find((o: any) => o.optionId === 'OPT-UPI-1000');
        assert(adminOptsRes.status === 200 && foundInactive && foundInactive.active === false, 'Admin endpoint must return inactive options');

        const publicOptsRes = await fetch(`${baseUrl}/payout/options`, {
          headers: { 'X-Forwarded-For': '10.10.11.3' }
        });
        const publicOptsData: any = await publicOptsRes.json();
        assert(
          !(publicOptsData.options || []).some((o: any) => o.optionId === 'OPT-UPI-1000'),
          'Public /api/payout/options must omit deactivated option'
        );

        await PayoutOption.updateOne({ optionId: 'OPT-UPI-1000' }, { $set: { active: true } });

        const auditFilteredRes = await fetch(
          `${baseUrl}/admin/audit-logs?action=PAYOUT_OPTION_UPDATED&search=OPT-UPI-1000&page=1&limit=5`,
          { headers: { Authorization: `Bearer ${adminToken}`, 'X-Forwarded-For': '10.10.11.4' } }
        );
        const auditFilteredData: any = await auditFilteredRes.json();
        assert(
          auditFilteredRes.status === 200 &&
            auditFilteredData.logs?.length >= 1 &&
            auditFilteredData.logs.every((l: any) => l.action === 'PAYOUT_OPTION_UPDATED') &&
            auditFilteredData.pagination?.page === 1 &&
            auditFilteredData.pagination?.limit === 5,
          'Filtered/paginated audit logs query failed'
        );

        const apiSrc = fs.readFileSync(path.resolve('src/services/api.ts'), 'utf8');
        for (const callPattern of [
          '/withdrawals/${encodeURIComponent(id)}',
          '/admin/withdrawals/${encodeURIComponent(id)}/approve',
          '/admin/withdrawals/${encodeURIComponent(id)}/reject',
          '/admin/payout-options/${encodeURIComponent(id)}'
        ]) {
          assert(apiSrc.includes(callPattern), `api.ts missing URL encoding for ${callPattern}`);
        }

        const txPageSrc = fs.readFileSync(path.resolve('src/pages/TransactionHistoryPage.tsx'), 'utf8');
        const payoutPageSrc = fs.readFileSync(path.resolve('src/pages/PayoutPage.tsx'), 'utf8');
        const walletPageSrc = fs.readFileSync(path.resolve('src/pages/WalletDashboardPage.tsx'), 'utf8');
        assert(
          txPageSrc.includes('Failed to Load Transactions') &&
            payoutPageSrc.includes('Failed to Load Payout Catalog') &&
            walletPageSrc.includes('Wallet Sync Error'),
          'Frontend data pages must render inline error & retry alerts instead of failing silently'
        );

        return 'CSV formulas escaped cleanly (negative numbers preserved); admin all-option view, URL encoding & inline UI error states verified';
      }
    );

    // P0-12: Non-destructive legacy Atlas migration dry-run, duplicate halt, confirmation guard & backfill
    await runCase(
      'P0-12',
      'Verify legacy migration dry-run, missing confirmation guard, duplicate halt, and non-destructive balanced JournalEntry backfill',
      async () => {
        const legacyUid = `USR-LEGACY-${Date.now()}`;
        const legacyEmail = `legacy_${Date.now()}@veloop.test`;

        // Insert raw legacy user & wallet & un-journaled transaction directly via collection to bypass schema defaults
        await User.collection.insertOne({
          userId: legacyUid,
          name: 'Legacy Atlas User',
          email: legacyEmail,
          passwordHash: 'legacy_hash_preserved',
          role: 'user',
          accountStatus: 'active',
          createdAt: new Date(),
          updatedAt: new Date()
        });
        await Wallet.create({ userId: legacyUid, ves: 1500, sves: 0, gems: 0, tokens: 0, spins: 0 });
        await WalletTransaction.create({
          transactionId: `TXN-LEG-${Date.now()}`,
          userId: legacyUid,
          currency: 'ves',
          type: 'CREDIT',
          amount: 1500,
          balanceBefore: 0,
          balanceAfter: 1500,
          source: 'BONUS',
          status: 'COMPLETED',
          description: 'Pre-double-entry Atlas credit'
        });

        // 1) Dry-run must perform 0 writes
        const dryReport = await runLegacyMigration({ dryRun: true });
        assert(dryReport.mode === 'DRY_RUN', 'Expected DRY_RUN mode');
        assert(dryReport.pendingActions.legacyTransactionsMissingJournal >= 1, 'Dry-run must detect un-journaled legacy tx');
        assert(dryReport.pendingActions.usersMissingReferralCode >= 1, 'Dry-run must detect missing referralCode');
        assert(dryReport.appliedActions.journalEntriesCreated === 0, 'Dry-run must create 0 JournalEntries');

        // 2) Apply without confirmApply=true must refuse
        let refusedUnconfirmed = false;
        try {
          await runLegacyMigration({ dryRun: false, confirmApply: false });
        } catch {
          refusedUnconfirmed = true;
        }
        assert(refusedUnconfirmed, 'Unconfirmed apply must be refused');

        // 3) Duplicate email conflict check must detect & halt before apply
        const dupUid = `USR-DUP-${Date.now()}`;
        await User.collection.dropIndex('email_1').catch(() => undefined);
        await User.collection.insertOne({
          userId: dupUid,
          name: 'Duplicate Email Row',
          email: legacyEmail,
          passwordHash: 'dup_hash',
          role: 'user',
          accountStatus: 'active',
          createdAt: new Date(),
          updatedAt: new Date()
        });

        let haltedOnDuplicate = false;
        try {
          await runLegacyMigration({ dryRun: false, confirmApply: true });
        } catch {
          haltedOnDuplicate = true;
        } finally {
          await User.collection.deleteOne({ userId: dupUid });
        }
        assert(haltedOnDuplicate, 'Apply must halt when duplicate canonical email exists');

        // 4) Confirmed apply must preserve wallet balance (1500), backfill security defaults + referralCode + 2 balanced journal legs
        const applyReport = await runLegacyMigration({ dryRun: false, confirmApply: true });
        assert(applyReport.mode === 'APPLIED', 'Expected APPLIED mode');
        assert(applyReport.appliedActions.transactionsBackfilled >= 1, 'Expected >= 1 legacy tx backfilled');
        assert(applyReport.appliedActions.journalEntriesCreated >= 2, 'Expected >= 2 balanced journal legs created');
        assert(
          applyReport.walletToLedgerDiscrepanciesAfter === applyReport.walletToLedgerDiscrepanciesBefore,
          `Migration must be non-destructive (discrepancies before=${applyReport.walletToLedgerDiscrepanciesBefore}, after=${applyReport.walletToLedgerDiscrepanciesAfter})`
        );

        const migratedUser = await User.findOne({ userId: legacyUid }).lean();
        const migratedWallet = await Wallet.findOne({ userId: legacyUid }).lean();
        const migratedTxs = await WalletTransaction.find({ userId: legacyUid, status: 'COMPLETED' }).lean();
        assert(
          migratedUser?.passwordHash === 'legacy_hash_preserved' &&
            migratedUser?.tokenVersion === 0 &&
            Boolean(migratedUser?.referralCode?.startsWith('VEL-')),
          'Migrated user must keep original passwordHash and receive security defaults + referralCode'
        );
        assert(migratedWallet?.ves === 1500, `Legacy wallet balance 1500 must remain untouched, got ${migratedWallet?.ves}`);
        const legacyLedgerSum = migratedTxs.reduce(
          (sum, tx) => (tx.type === 'CREDIT' ? sum + tx.amount : sum - tx.amount),
          0
        );
        assert(legacyLedgerSum === migratedWallet?.ves, `Legacy user wallet (${migratedWallet?.ves}) must equal ledger net (${legacyLedgerSum})`);
        assert(Boolean(migratedTxs[0]?.journalGroupId), 'Legacy transaction must gain journalGroupId');

        const groupCheck = await JournalService.verifyJournalGroupBalance(migratedTxs[0]!.journalGroupId!);
        assert(groupCheck.balanced && groupCheck.entryCount === 2, 'Backfilled journal group must have 2 balanced legs');

        return `Dry-run (0 writes), confirmation check, duplicate halt, and confirmed backfill (2 balanced legs, wallet=1500 preserved) passed`;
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

runP0Suite().catch((err) => {
  console.log('Fatal P0 suite error:', err?.message || err);
  process.exit(1);
});
