import { Router, Response } from 'express';
import { randomUUID } from 'crypto';
import { authenticateToken, AuthRequest, requireAdmin } from '../middleware/auth.js';
import { rateLimiter } from '../middleware/rateLimiter.js';
import { WalletService } from '../services/walletService.js';
import { Withdrawal } from '../models/Withdrawal.js';
import { WalletTransaction } from '../models/WalletTransaction.js';
import { JournalEntry } from '../models/JournalEntry.js';
import { Wallet } from '../models/Wallet.js';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import { CurrencyType } from '../models/Wallet.js';
import { runInTransaction } from '../utils/dbTransaction.js';
import { hasUnsafeMongoKeys, isPlainObject, parseOptionalStringParam } from '../utils/validation.js';

const router = Router();
const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

router.get('/', authenticateToken, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const wallet = await WalletService.getWallet(userId);

    res.json({
      success: true,
      wallet: {
        userId: wallet.userId,
        ves: wallet.ves,
        sves: wallet.sves,
        gems: wallet.gems,
        tokens: wallet.tokens,
        spins: wallet.spins,
        updatedAt: wallet.updatedAt
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Could not fetch wallet data' });
  }
});

router.get('/summary', authenticateToken, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const wallet = await WalletService.getWallet(userId);

    const creditAgg = await WalletTransaction.aggregate([
      { $match: { userId, currency: 'ves', type: 'CREDIT', status: 'COMPLETED' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalEarnedVes = creditAgg.length > 0 ? creditAgg[0].total : 0;

    const debitAgg = await WalletTransaction.aggregate([
      { $match: { userId, currency: 'ves', type: 'DEBIT', source: 'WITHDRAWAL', status: 'COMPLETED' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalWithdrawnVes = debitAgg.length > 0 ? debitAgg[0].total : 0;

    const pendingWithdrawals = await Withdrawal.find({
      userId,
      status: { $in: ['PENDING', 'PROCESSING'] }
    });
    const pendingCount = pendingWithdrawals.length;
    const pendingVes = pendingWithdrawals.reduce((sum, item) => sum + item.currencyAmount, 0);

    res.json({
      success: true,
      summary: {
        currentBalances: {
          ves: wallet.ves,
          sves: wallet.sves,
          gems: wallet.gems,
          tokens: wallet.tokens,
          spins: wallet.spins
        },
        totalEarnedVes,
        totalWithdrawnVes,
        pendingWithdrawals: {
          count: pendingCount,
          currencyAmount: pendingVes
        }
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Could not generate wallet summary' });
  }
});

router.get('/transactions', authenticateToken, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const rawPage = parseInt(req.query.page as string, 10);
    const rawLimit = parseInt(req.query.limit as string, 10);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 15;
    const currencyCheck = parseOptionalStringParam(req.query.currency, 32);
    const typeCheck = parseOptionalStringParam(req.query.type, 32);
    const sourceCheck = parseOptionalStringParam(req.query.source, 64);

    if (!currencyCheck.valid || !typeCheck.valid || !sourceCheck.valid) {
      res.status(400).json({ success: false, message: 'Invalid filter query parameter format' });
      return;
    }

    const result = await WalletService.getTransactions(userId, {
      page,
      limit,
      currency: currencyCheck.value || 'ALL',
      type: typeCheck.value || 'ALL',
      source: sourceCheck.value || 'ALL'
    });

    res.json({
      success: true,
      data: result.transactions,
      pagination: {
        page: result.page,
        limit,
        total: result.total,
        totalPages: result.totalPages
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Could not fetch transaction history' });
  }
});

router.post(
  '/claim-daily',
  authenticateToken,
  rateLimiter({
    windowMs: 60000,
    maxRequests: 20,
    namespace: 'wallet-claim-daily',
    message: 'Too many daily reward claim requests, please wait'
  }),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const now = new Date();
      const cutoff = new Date(now.getTime() - DAILY_COOLDOWN_MS);

      await WalletService.getWallet(userId);

      // Atomic cooldown lock prevents concurrent double-claims even on standalone MongoDB nodes
      const prevWallet = await Wallet.findOneAndUpdate(
        {
          userId,
          $or: [
            { lastDailyClaimAt: { $exists: false } },
            { lastDailyClaimAt: null },
            { lastDailyClaimAt: { $lte: cutoff } }
          ]
        },
        { $set: { lastDailyClaimAt: now } },
        { returnDocument: 'before' }
      );

      if (!prevWallet) {
        const currentWallet = await Wallet.findOne({ userId }).lean();
        const claimBaseTime = currentWallet?.lastDailyClaimAt
          ? new Date(currentWallet.lastDailyClaimAt).getTime()
          : now.getTime();
        const waitMinutes = Math.max(
          1,
          Math.ceil((claimBaseTime + DAILY_COOLDOWN_MS - now.getTime()) / (60 * 1000))
        );
        res.status(400).json({
          success: false,
          message: `Daily reward already claimed today. Next reward available in ${Math.floor(waitMinutes / 60)}h ${waitMinutes % 60}m.`
        });
        return;
      }

      // Check historical DAILY_REWARD transactions (for seeded/pre-existing claims without lastDailyClaimAt)
      const legacyRecentDaily = await WalletTransaction.findOne({
        userId,
        source: 'DAILY_REWARD',
        createdAt: { $gte: cutoff }
      }).sort({ createdAt: -1 });

      if (legacyRecentDaily) {
        await Wallet.updateOne(
          { userId },
          { $set: { lastDailyClaimAt: legacyRecentDaily.createdAt } }
        );
        const waitMinutes = Math.max(
          1,
          Math.ceil((legacyRecentDaily.createdAt.getTime() + DAILY_COOLDOWN_MS - now.getTime()) / (60 * 1000))
        );
        res.status(400).json({
          success: false,
          message: `Daily reward already claimed today. Next reward available in ${Math.floor(waitMinutes / 60)}h ${waitMinutes % 60}m.`
        });
        return;
      }

      const claimRefId = `DAILY-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;

      const { result } = await runInTransaction(async ({ session, transactional }) => {
        let vesCredited = false;
        try {
          await WalletService.creditWallet({
            userId,
            currency: 'ves',
            amount: 250,
            source: 'DAILY_REWARD',
            referenceId: claimRefId,
            referenceType: 'DAILY_CLAIM',
            description: 'Daily login streak reward (+250 VEs)',
            session
          });
          vesCredited = true;

          const spinCredit = await WalletService.creditWallet({
            userId,
            currency: 'spins',
            amount: 1,
            source: 'DAILY_REWARD',
            referenceId: claimRefId,
            referenceType: 'DAILY_CLAIM',
            description: 'Daily bonus lucky spin (+1 Spin)',
            session
          });

          return spinCredit.wallet;
        } catch (err) {
          if (!transactional) {
            await Wallet.updateOne(
              { userId },
              { $set: { lastDailyClaimAt: prevWallet.lastDailyClaimAt ?? null } }
            ).catch(() => undefined);

            if (vesCredited) {
              await WalletService.debitWallet({
                userId,
                currency: 'ves',
                amount: 250,
                source: 'CORRECTION',
                referenceId: claimRefId,
                referenceType: 'DAILY_CLAIM_ROLLBACK',
                description: `Rollback failed daily claim (+250 VEs) [${claimRefId}]`
              }).catch(() => undefined);
            }
          }
          throw err;
        }
      });

      res.json({
        success: true,
        message: 'Daily reward claimed! +250 VEs and +1 Spin added to your wallet.',
        wallet: result
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message || 'Failed to claim daily reward' });
    }
  }
);

router.post(
  '/spin',
  authenticateToken,
  rateLimiter({
    windowMs: 60000,
    maxRequests: 30,
    namespace: 'wallet-spin',
    message: 'Too many Fortune Wheel spin requests, please slow down'
  }),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const spinRefId = `SPIN-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;

      const prizes: Array<{ currency: CurrencyType; amount: number; label: string }> = [
        { currency: 'ves', amount: 300, label: '300 VEs' },
        { currency: 'ves', amount: 500, label: '500 VEs' },
        { currency: 'ves', amount: 1000, label: '1,000 VEs Super Prize!' },
        { currency: 'gems', amount: 15, label: '15 Gems' },
        { currency: 'tokens', amount: 50, label: '50 Tokens' },
        { currency: 'sves', amount: 100, label: '100 Staked VEs' }
      ];

      const won = prizes[Math.floor(Math.random() * prizes.length)];

      const { result } = await runInTransaction(async ({ session, transactional }) => {
        await WalletService.debitWallet({
          userId,
          currency: 'spins',
          amount: 1,
          source: 'GAME_REWARD',
          referenceId: spinRefId,
          referenceType: 'FORTUNE_WHEEL',
          description: 'Spun the VELoop Fortune Wheel (-1 Spin)',
          session
        });

        try {
          const creditResult = await WalletService.creditWallet({
            userId,
            currency: won.currency,
            amount: won.amount,
            source: 'GAME_REWARD',
            referenceId: spinRefId,
            referenceType: 'FORTUNE_WHEEL',
            description: `Fortune Wheel Won: ${won.label}`,
            session
          });
          return creditResult.wallet;
        } catch (creditErr) {
          if (!transactional) {
            await WalletService.creditWallet({
              userId,
              currency: 'spins',
              amount: 1,
              source: 'REFUND',
              referenceId: spinRefId,
              referenceType: 'SPIN_ROLLBACK',
              description: `Automatic spin refund after wheel reward failure (${spinRefId})`
            }).catch(() => undefined);
          }
          throw creditErr;
        }
      });

      res.json({
        success: true,
        prize: won,
        message: `Congratulations! You won ${won.label}!`,
        wallet: result
      });
    } catch (err: any) {
      res.status(400).json({ success: false, message: err.message || 'Wheel spin failed' });
    }
  }
);

router.post(
  '/credit',
  authenticateToken,
  requireAdmin,
  rateLimiter({ windowMs: 60000, maxRequests: 60, namespace: 'wallet-admin-credit' }),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const body = isPlainObject(req.body) ? req.body : {};
      if (hasUnsafeMongoKeys(body)) {
        res.status(400).json({ success: false, message: 'Invalid request payload' });
        return;
      }

      const { targetUserId, currency, amount, description } = body;
      const numAmount = Number(amount);
      if (
        typeof targetUserId !== 'string' ||
        !targetUserId.trim() ||
        typeof currency !== 'string' ||
        (description !== undefined && typeof description !== 'string') ||
        !Number.isFinite(numAmount) ||
        numAmount <= 0
      ) {
        res.status(400).json({ success: false, message: 'targetUserId, valid currency, and positive finite amount required' });
        return;
      }

      const user = await User.findOne({ userId: targetUserId.trim() });
      if (!user) {
        res.status(404).json({ success: false, message: 'Target user does not exist' });
        return;
      }

      const cleanCurrency = currency.trim().toLowerCase() as CurrencyType;
      const cleanDescription = description?.trim() || `Admin manual credit by ${req.user!.email}`;

      const { result } = await runInTransaction(async ({ session, transactional }) => {
        const opResult = await WalletService.creditWallet({
          userId: user.userId,
          currency: cleanCurrency,
          amount: numAmount,
          source: 'ADMIN_CREDIT',
          referenceType: 'ADMIN_ADJUSTMENT',
          description: cleanDescription,
          session
        });

        const auditPayload = {
          actorId: req.user!.userId,
          action: 'ADMIN_WALLET_CREDIT',
          targetUserId: user.userId,
          targetType: 'Wallet',
          metadata: { currency: cleanCurrency, amount: numAmount, reason: description?.trim() || null }
        };

        try {
          if (session) {
            await AuditLog.create([auditPayload], { session });
          } else {
            await AuditLog.create(auditPayload);
          }
          return opResult;
        } catch (auditErr) {
          if (!transactional) {
            if (opResult.transaction.journalGroupId) {
              await JournalEntry.deleteMany({ journalGroupId: opResult.transaction.journalGroupId }).catch(
                () => undefined
              );
            }
            await WalletTransaction.deleteOne({ transactionId: opResult.transaction.transactionId }).catch(
              () => undefined
            );
            await Wallet.findOneAndUpdate(
              { userId: user.userId, [cleanCurrency]: { $gte: numAmount } },
              { $inc: { [cleanCurrency]: -numAmount } }
            ).catch(() => undefined);
          }
          throw auditErr;
        }
      });

      res.json({
        success: true,
        message: `Credited ${numAmount} ${currency.trim().toUpperCase()} to user ${user.userId}`,
        wallet: result.wallet,
        transaction: result.transaction
      });
    } catch (err: any) {
      res.status(400).json({ success: false, message: err.message });
    }
  }
);

router.post(
  '/debit',
  authenticateToken,
  requireAdmin,
  rateLimiter({ windowMs: 60000, maxRequests: 60, namespace: 'wallet-admin-debit' }),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const body = isPlainObject(req.body) ? req.body : {};
      if (hasUnsafeMongoKeys(body)) {
        res.status(400).json({ success: false, message: 'Invalid request payload' });
        return;
      }

      const { targetUserId, currency, amount, description } = body;
      const numAmount = Number(amount);
      if (
        typeof targetUserId !== 'string' ||
        !targetUserId.trim() ||
        typeof currency !== 'string' ||
        (description !== undefined && typeof description !== 'string') ||
        !Number.isFinite(numAmount) ||
        numAmount <= 0
      ) {
        res.status(400).json({ success: false, message: 'targetUserId, valid currency, and positive finite amount required' });
        return;
      }

      const user = await User.findOne({ userId: targetUserId.trim() });
      if (!user) {
        res.status(404).json({ success: false, message: 'Target user does not exist' });
        return;
      }

      const cleanCurrency = currency.trim().toLowerCase() as CurrencyType;
      const cleanDescription = description?.trim() || `Admin manual debit by ${req.user!.email}`;

      const { result } = await runInTransaction(async ({ session, transactional }) => {
        const opResult = await WalletService.debitWallet({
          userId: user.userId,
          currency: cleanCurrency,
          amount: numAmount,
          source: 'ADMIN_DEBIT',
          referenceType: 'ADMIN_ADJUSTMENT',
          description: cleanDescription,
          session
        });

        const auditPayload = {
          actorId: req.user!.userId,
          action: 'ADMIN_WALLET_DEBIT',
          targetUserId: user.userId,
          targetType: 'Wallet',
          metadata: { currency: cleanCurrency, amount: numAmount, reason: description?.trim() || null }
        };

        try {
          if (session) {
            await AuditLog.create([auditPayload], { session });
          } else {
            await AuditLog.create(auditPayload);
          }
          return opResult;
        } catch (auditErr) {
          if (!transactional) {
            if (opResult.transaction.journalGroupId) {
              await JournalEntry.deleteMany({ journalGroupId: opResult.transaction.journalGroupId }).catch(
                () => undefined
              );
            }
            await WalletTransaction.deleteOne({ transactionId: opResult.transaction.transactionId }).catch(
              () => undefined
            );
            await Wallet.findOneAndUpdate(
              { userId: user.userId },
              { $inc: { [cleanCurrency]: numAmount } }
            ).catch(() => undefined);
          }
          throw auditErr;
        }
      });

      res.json({
        success: true,
        message: `Debited ${numAmount} ${currency.trim().toUpperCase()} from user ${user.userId}`,
        wallet: result.wallet,
        transaction: result.transaction
      });
    } catch (err: any) {
      res.status(400).json({ success: false, message: err.message });
    }
  }
);

export default router;
