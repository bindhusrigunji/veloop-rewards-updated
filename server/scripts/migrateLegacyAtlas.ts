import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { pathToFileURL } from 'url';
import { User } from '../models/User.js';
import { Wallet, CurrencyType } from '../models/Wallet.js';
import { WalletTransaction, TransactionSource, TransactionType } from '../models/WalletTransaction.js';
import { JournalEntry } from '../models/JournalEntry.js';
import { Withdrawal } from '../models/Withdrawal.js';
import { PayoutOption } from '../models/PayoutOption.js';
import { Referral } from '../models/Referral.js';
import { AuditLog } from '../models/AuditLog.js';
import { IdempotencyLock } from '../models/IdempotencyLock.js';
import { JournalService } from '../services/journalService.js';
import { resolveMongoEnvConfig, maskMongoUri } from '../db.js';

export interface MigrationOptions {
  dryRun?: boolean;
  confirmApply?: boolean;
}

export interface LegacyMigrationReport {
  mode: 'DRY_RUN' | 'APPLIED';
  conflictsDetected: boolean;
  conflicts: {
    duplicateEmails: Array<{ email: string; userIds: string[] }>;
    duplicateWithdrawalIdempotencyKeys: Array<{ userId: string; idempotencyKey: string; withdrawalIds: string[] }>;
    duplicateReferralCodes: Array<{ referralCode: string; userIds: string[] }>;
  };
  scanned: {
    users: number;
    wallets: number;
    transactions: number;
    journalEntries: number;
    withdrawals: number;
  };
  pendingActions: {
    usersMissingSecurityDefaults: number;
    usersMissingReferralCode: number;
    walletsBackfillableDailyClaimAt: number;
    legacyTransactionsMissingJournal: number;
  };
  appliedActions: {
    usersUpdated: number;
    walletsUpdated: number;
    transactionsBackfilled: number;
    journalEntriesCreated: number;
    indexesSynchronized: boolean;
  };
  walletToLedgerDiscrepanciesBefore: number;
  walletToLedgerDiscrepanciesAfter: number;
}

const ALL_CURRENCIES: CurrencyType[] = ['ves', 'sves', 'gems', 'tokens', 'spins'];

async function computeWalletToLedgerDiscrepancies(): Promise<number> {
  const [wallets, completedTxs] = await Promise.all([
    Wallet.find({}).lean(),
    WalletTransaction.find({ status: 'COMPLETED' }).lean()
  ]);

  const walletMap = new Map(wallets.map((w) => [w.userId, w]));
  const ledgerNetByUser = new Map<string, Record<CurrencyType, number>>();

  for (const tx of completedTxs) {
    const cur = tx.currency as CurrencyType;
    if (!ALL_CURRENCIES.includes(cur)) continue;
    if (!ledgerNetByUser.has(tx.userId)) {
      ledgerNetByUser.set(tx.userId, { ves: 0, sves: 0, gems: 0, tokens: 0, spins: 0 });
    }
    const tally = ledgerNetByUser.get(tx.userId)!;
    if (tx.type === 'CREDIT') tally[cur] += tx.amount;
    else if (tx.type === 'DEBIT') tally[cur] -= tx.amount;
  }

  const allUserIds = new Set<string>([...walletMap.keys(), ...ledgerNetByUser.keys()]);
  let discrepancies = 0;

  for (const uid of allUserIds) {
    const w = walletMap.get(uid);
    const expected = ledgerNetByUser.get(uid) || { ves: 0, sves: 0, gems: 0, tokens: 0, spins: 0 };
    for (const cur of ALL_CURRENCIES) {
      const actual = w ? Number(w[cur] || 0) : 0;
      if (Math.abs(actual - Number(expected[cur] || 0)) > 1e-9) {
        discrepancies += 1;
      }
    }
  }

  return discrepancies;
}

export async function runLegacyMigration(
  options: MigrationOptions = {}
): Promise<LegacyMigrationReport> {
  const dryRun = options.dryRun !== false;
  const confirmApply = Boolean(options.confirmApply);

  if (!dryRun && !confirmApply) {
    throw new Error(
      'Refusing to apply legacy migration without explicit confirmation (confirmApply=true / --confirm-atlas-migration)'
    );
  }

  if (mongoose.connection.readyState !== 1) {
    throw new Error('Database connection must be open before running migration');
  }

  const [users, wallets, transactions, journals, withdrawals] = await Promise.all([
    User.find({}).lean(),
    Wallet.find({}).lean(),
    WalletTransaction.find({}).lean(),
    JournalEntry.find({}).lean(),
    Withdrawal.find({}).lean()
  ]);

  // 1. Pre-flight duplicate checks before applying unique indexes
  const emailGroups = new Map<string, string[]>();
  const refCodeGroups = new Map<string, string[]>();
  const existingRefCodes = new Set<string>();

  for (const u of users) {
    const canonicalEmail = (u.email || '').trim().toLowerCase();
    if (canonicalEmail) {
      const list = emailGroups.get(canonicalEmail) || [];
      list.push(u.userId);
      emailGroups.set(canonicalEmail, list);
    }

    if (typeof u.referralCode === 'string' && u.referralCode.trim()) {
      const canonicalCode = u.referralCode.trim().toUpperCase();
      existingRefCodes.add(canonicalCode);
      const list = refCodeGroups.get(canonicalCode) || [];
      list.push(u.userId);
      refCodeGroups.set(canonicalCode, list);
    }
  }

  const withdrawalKeyGroups = new Map<string, string[]>();
  for (const w of withdrawals) {
    if (typeof w.idempotencyKey === 'string' && w.idempotencyKey.trim()) {
      const composite = `${w.userId}::${w.idempotencyKey.trim()}`;
      const list = withdrawalKeyGroups.get(composite) || [];
      list.push(w.withdrawalId);
      withdrawalKeyGroups.set(composite, list);
    }
  }

  const duplicateEmails = Array.from(emailGroups.entries())
    .filter(([, userIds]) => userIds.length > 1)
    .map(([email, userIds]) => ({ email, userIds }));

  const duplicateReferralCodes = Array.from(refCodeGroups.entries())
    .filter(([, userIds]) => userIds.length > 1)
    .map(([referralCode, userIds]) => ({ referralCode, userIds }));

  const duplicateWithdrawalIdempotencyKeys = Array.from(withdrawalKeyGroups.entries())
    .filter(([, withdrawalIds]) => withdrawalIds.length > 1)
    .map(([composite, withdrawalIds]) => {
      const [userId, idempotencyKey] = composite.split('::');
      return { userId, idempotencyKey, withdrawalIds };
    });

  const conflictsDetected =
    duplicateEmails.length > 0 ||
    duplicateReferralCodes.length > 0 ||
    duplicateWithdrawalIdempotencyKeys.length > 0;

  // 2. Scan for missing fields & legacy un-journaled transactions
  const journalGroupsById = new Map<string, number>();
  const journalByTransactionId = new Map<string, string>();
  for (const j of journals) {
    journalGroupsById.set(j.journalGroupId, (journalGroupsById.get(j.journalGroupId) || 0) + 1);
    if (j.transactionId) {
      journalByTransactionId.set(j.transactionId, j.journalGroupId);
    }
  }

  const usersNeedingSecurity = users.filter(
    (u) =>
      u.tokenVersion === undefined ||
      u.tokenVersion === null ||
      u.failedLoginAttempts === undefined ||
      u.failedLoginAttempts === null ||
      !u.accountStatus
  );

  const usersNeedingRefCode = users.filter(
    (u) => typeof u.referralCode !== 'string' || u.referralCode.trim().length === 0
  );

  // Latest daily reward date per user for optional lastDailyClaimAt backfill
  const latestDailyByUser = new Map<string, Date>();
  for (const tx of transactions) {
    if (tx.source === 'DAILY_REWARD' && tx.status === 'COMPLETED' && tx.createdAt) {
      const prev = latestDailyByUser.get(tx.userId);
      const dt = new Date(tx.createdAt);
      if (!prev || dt.getTime() > prev.getTime()) {
        latestDailyByUser.set(tx.userId, dt);
      }
    }
  }

  const walletsNeedingDailyClaim = wallets.filter(
    (w) => (w.lastDailyClaimAt === undefined || w.lastDailyClaimAt === null) && latestDailyByUser.has(w.userId)
  );

  const legacyTxsMissingJournal = transactions.filter((tx) => {
    if (tx.amount <= 0) return false;
    if (tx.journalGroupId && (journalGroupsById.get(tx.journalGroupId) || 0) >= 2) {
      return false;
    }
    const existingGroupForTx = journalByTransactionId.get(tx.transactionId);
    if (existingGroupForTx && (journalGroupsById.get(existingGroupForTx) || 0) >= 2) {
      return false;
    }
    return true;
  });

  const discrepanciesBefore = await computeWalletToLedgerDiscrepancies();

  if (dryRun) {
    return {
      mode: 'DRY_RUN',
      conflictsDetected,
      conflicts: {
        duplicateEmails,
        duplicateWithdrawalIdempotencyKeys,
        duplicateReferralCodes
      },
      scanned: {
        users: users.length,
        wallets: wallets.length,
        transactions: transactions.length,
        journalEntries: journals.length,
        withdrawals: withdrawals.length
      },
      pendingActions: {
        usersMissingSecurityDefaults: usersNeedingSecurity.length,
        usersMissingReferralCode: usersNeedingRefCode.length,
        walletsBackfillableDailyClaimAt: walletsNeedingDailyClaim.length,
        legacyTransactionsMissingJournal: legacyTxsMissingJournal.length
      },
      appliedActions: {
        usersUpdated: 0,
        walletsUpdated: 0,
        transactionsBackfilled: 0,
        journalEntriesCreated: 0,
        indexesSynchronized: false
      },
      walletToLedgerDiscrepanciesBefore: discrepanciesBefore,
      walletToLedgerDiscrepanciesAfter: discrepanciesBefore
    };
  }

  if (conflictsDetected) {
    throw new Error(
      `Migration halted due to uniqueness conflicts: duplicateEmails=${duplicateEmails.length}, duplicateReferralCodes=${duplicateReferralCodes.length}, duplicateWithdrawalIdempotencyKeys=${duplicateWithdrawalIdempotencyKeys.length}`
    );
  }

  // 3. Apply non-destructive defaults, referral codes, and balanced JournalEntry backfills
  let usersUpdated = 0;
  const userUpdateIds = new Set<string>();

  for (const u of usersNeedingSecurity) {
    const setFields: Record<string, any> = {};
    if (u.tokenVersion === undefined || u.tokenVersion === null) setFields.tokenVersion = 0;
    if (u.failedLoginAttempts === undefined || u.failedLoginAttempts === null) setFields.failedLoginAttempts = 0;
    if (u.lockUntil === undefined) setFields.lockUntil = null;
    if (!u.accountStatus) setFields.accountStatus = 'active';
    if (Object.keys(setFields).length > 0) {
      await User.updateOne({ userId: u.userId }, { $set: setFields });
      userUpdateIds.add(u.userId);
    }
  }

  for (const u of usersNeedingRefCode) {
    let generated = '';
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = `VEL-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
      if (!existingRefCodes.has(candidate)) {
        generated = candidate;
        existingRefCodes.add(candidate);
        break;
      }
    }
    if (generated) {
      await User.updateOne({ userId: u.userId }, { $set: { referralCode: generated } });
      userUpdateIds.add(u.userId);
    }
  }
  usersUpdated = userUpdateIds.size;

  let walletsUpdated = 0;
  for (const w of walletsNeedingDailyClaim) {
    const dt = latestDailyByUser.get(w.userId);
    if (dt) {
      await Wallet.updateOne(
        { userId: w.userId, $or: [{ lastDailyClaimAt: null }, { lastDailyClaimAt: { $exists: false } }] },
        { $set: { lastDailyClaimAt: dt } }
      );
      walletsUpdated += 1;
    }
  }

  let transactionsBackfilled = 0;
  let journalEntriesCreated = 0;

  for (const tx of legacyTxsMissingJournal) {
    const resolvedGroupId =
      tx.journalGroupId ||
      journalByTransactionId.get(tx.transactionId) ||
      JournalService.generateJournalGroupId();

    const existingEntriesCount = await JournalEntry.countDocuments({ journalGroupId: resolvedGroupId });
    if (existingEntriesCount === 0) {
      const legs = JournalService.buildWalletTransactionLegs({
        userId: tx.userId,
        currency: tx.currency as CurrencyType,
        type: tx.type as TransactionType,
        amount: tx.amount,
        source: tx.source as TransactionSource,
        referenceId: tx.referenceId,
        referenceType: tx.referenceType || 'LEGACY_BACKFILL',
        transactionId: tx.transactionId,
        description: tx.description
      });
      const posted = await JournalService.postJournalGroup(legs, { journalGroupId: resolvedGroupId });
      journalEntriesCreated += posted.entries.length;
    }

    if (!tx.journalGroupId) {
      await WalletTransaction.updateOne(
        { transactionId: tx.transactionId },
        { $set: { journalGroupId: resolvedGroupId } }
      );
    }
    transactionsBackfilled += 1;
  }

  await Promise.all([
    User.syncIndexes(),
    Wallet.syncIndexes(),
    WalletTransaction.syncIndexes(),
    JournalEntry.syncIndexes(),
    Withdrawal.syncIndexes(),
    PayoutOption.syncIndexes(),
    Referral.syncIndexes(),
    AuditLog.syncIndexes(),
    IdempotencyLock.syncIndexes()
  ]);

  const discrepanciesAfter = await computeWalletToLedgerDiscrepancies();

  await AuditLog.create({
    actorId: 'SYSTEM_MIGRATION',
    action: 'LEGACY_ATLAS_MIGRATION_COMPLETED',
    targetType: 'Database',
    referenceId: 'ATLAS_SCHEMA_V2',
    metadata: {
      usersUpdated,
      walletsUpdated,
      transactionsBackfilled,
      journalEntriesCreated,
      discrepanciesBefore,
      discrepanciesAfter
    }
  });

  return {
    mode: 'APPLIED',
    conflictsDetected,
    conflicts: {
      duplicateEmails,
      duplicateWithdrawalIdempotencyKeys,
      duplicateReferralCodes
    },
    scanned: {
      users: users.length,
      wallets: wallets.length,
      transactions: transactions.length,
      journalEntries: journals.length,
      withdrawals: withdrawals.length
    },
    pendingActions: {
      usersMissingSecurityDefaults: usersNeedingSecurity.length,
      usersMissingReferralCode: usersNeedingRefCode.length,
      walletsBackfillableDailyClaimAt: walletsNeedingDailyClaim.length,
      legacyTransactionsMissingJournal: legacyTxsMissingJournal.length
    },
    appliedActions: {
      usersUpdated,
      walletsUpdated,
      transactionsBackfilled,
      journalEntriesCreated,
      indexesSynchronized: true
    },
    walletToLedgerDiscrepanciesBefore: discrepanciesBefore,
    walletToLedgerDiscrepanciesAfter: discrepanciesAfter
  };
}

async function runCli() {
  const args = new Set(process.argv.slice(2));
  const applyRequested = args.has('--apply');
  const confirmApply = args.has('--confirm-atlas-migration');
  const dryRun = !applyRequested;

  const resolved = resolveMongoEnvConfig(process.env);
  if (!resolved.uri) {
    console.error('[Migration Error] MONGODB_URI or MONGODB_URL must be set. Embedded fallback is disabled for CLI migration.');
    process.exit(1);
  }

  console.log(`[Migration] Target (${resolved.envSource}): ${maskMongoUri(resolved.uri)}`);
  console.log(`[Migration] Mode: ${dryRun ? 'DRY-RUN (read-only)' : 'APPLY (confirmed)'}`);

  await mongoose.connect(resolved.uri, {
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 8000
  });

  try {
    const report = await runLegacyMigration({ dryRun, confirmApply });
    console.log(JSON.stringify(report, null, 2));
    if (report.conflictsDetected) {
      process.exitCode = 2;
    }
  } finally {
    await mongoose.disconnect();
  }
}

const isCliEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCliEntry) {
  runCli().catch((err: any) => {
    console.error('[Migration Fatal]', err?.message || err);
    process.exit(1);
  });
}
