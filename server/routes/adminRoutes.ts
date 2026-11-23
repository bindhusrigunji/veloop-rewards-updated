import { Router, Response } from 'express';
import { randomUUID } from 'crypto';
import { authenticateToken, requireAdmin, AuthRequest } from '../middleware/auth.js';
import { User } from '../models/User.js';
import { Wallet } from '../models/Wallet.js';
import { Withdrawal } from '../models/Withdrawal.js';
import { AuditLog } from '../models/AuditLog.js';
import { PayoutOption } from '../models/PayoutOption.js';
import { WalletService } from '../services/walletService.js';
import { PayoutService } from '../services/payoutService.js';
import { CurrencyType } from '../models/Wallet.js';
import { hasUnsafeMongoKeys, isPlainObject, parseOptionalStringParam } from '../utils/validation.js';

const router = Router();

router.use(authenticateToken);
router.use(requireAdmin);

router.get('/users', async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const users = await User.find({}).sort({ createdAt: -1 });
    const userIds = users.map((u) => u.userId);
    const wallets = await Wallet.find({ userId: { $in: userIds } });
    const walletMap = new Map(wallets.map((w) => [w.userId, w]));

    const result = users.map((u) => ({
      userId: u.userId,
      name: u.name,
      email: u.email,
      role: u.role,
      accountStatus: u.accountStatus,
      referralCode: u.referralCode,
      referredByUserId: u.referredByUserId,
      createdAt: u.createdAt,
      wallet: walletMap.get(u.userId) || {
        ves: 0,
        sves: 0,
        gems: 0,
        tokens: 0,
        spins: 0
      }
    }));

    res.json({ success: true, users: result });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to fetch users' });
  }
});

router.get('/withdrawals', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const statusCheck = parseOptionalStringParam(req.query.status, 32);
    if (!statusCheck.valid) {
      res.status(400).json({ success: false, message: 'Invalid status filter parameter' });
      return;
    }
    const status = statusCheck.value;
    const query: Record<string, any> = {};
    if (status && status !== 'ALL') {
      query.status = status.toUpperCase();
    }

    const withdrawals = await Withdrawal.find(query).sort({ requestedAt: -1 });

    const userIds = Array.from(new Set(withdrawals.map((w) => w.userId)));
    const users = await User.find({ userId: { $in: userIds } });
    const userMap = new Map(users.map((u) => [u.userId, { name: u.name, email: u.email }]));

    const enriched = withdrawals.map((w) => ({
      ...w.toObject(),
      user: userMap.get(w.userId) || { name: 'Unknown User', email: 'N/A' }
    }));

    res.json({ success: true, withdrawals: enriched });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to fetch withdrawals' });
  }
});

router.patch('/withdrawals/:id/approve', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const withdrawalId = req.params.id;
    const body = isPlainObject(req.body) ? req.body : {};
    const { reviewNote } = body;
    const adminId = req.user!.userId;

    if (reviewNote !== undefined && (typeof reviewNote !== 'string' || reviewNote.length > 500)) {
      res.status(400).json({ success: false, message: 'reviewNote must be a string up to 500 characters' });
      return;
    }

    const withdrawal = await PayoutService.approveWithdrawal(withdrawalId, adminId, reviewNote?.trim());

    res.json({
      success: true,
      message: `Withdrawal ${withdrawalId} has been successfully approved!`,
      withdrawal
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.patch('/withdrawals/:id/reject', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const withdrawalId = req.params.id;
    const body = isPlainObject(req.body) ? req.body : {};
    const { rejectionReason } = body;
    const adminId = req.user!.userId;

    if (typeof rejectionReason !== 'string' || rejectionReason.trim().length === 0 || rejectionReason.length > 500) {
      res.status(400).json({ success: false, message: 'A rejection reason (1-500 characters) is required for audit compliance' });
      return;
    }

    const withdrawal = await PayoutService.rejectWithdrawal(withdrawalId, adminId, rejectionReason.trim());

    res.json({
      success: true,
      message: `Withdrawal ${withdrawalId} rejected. ${withdrawal.currencyAmount} VEs have been refunded back to user.`,
      withdrawal
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post('/wallet/credit', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const { targetUserId, currency, amount, reason } = body;

    if (
      typeof targetUserId !== 'string' ||
      !targetUserId.trim() ||
      typeof currency !== 'string' ||
      !currency.trim() ||
      amount === undefined ||
      (reason !== undefined && (typeof reason !== 'string' || reason.length > 300))
    ) {
      res.status(400).json({ success: false, message: 'Valid targetUserId, currency, and amount strings are required' });
      return;
    }

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      res.status(400).json({ success: false, message: 'Amount must be a positive finite number' });
      return;
    }

    const cleanUserId = targetUserId.trim();
    const cleanCurrency = currency.trim().toLowerCase() as CurrencyType;
    const cleanReason = reason?.trim();

    const user = await User.findOne({ userId: cleanUserId });
    if (!user) {
      res.status(404).json({ success: false, message: 'Target user does not exist' });
      return;
    }

    const result = await WalletService.creditWallet({
      userId: cleanUserId,
      currency: cleanCurrency,
      amount: numAmount,
      source: 'ADMIN_CREDIT',
      description: cleanReason || `Admin credit granted by ${req.user!.name} (${req.user!.email})`
    });

    await AuditLog.create({
      actorId: req.user!.userId,
      action: 'ADMIN_WALLET_CREDIT',
      targetUserId: cleanUserId,
      targetType: 'Wallet',
      metadata: { currency: cleanCurrency, amount: numAmount, reason: cleanReason || null }
    });

    res.json({
      success: true,
      message: `Successfully credited ${numAmount} ${cleanCurrency.toUpperCase()} to ${user.name}`,
      wallet: result.wallet,
      transaction: result.transaction
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.post('/wallet/debit', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const { targetUserId, currency, amount, reason } = body;

    if (
      typeof targetUserId !== 'string' ||
      !targetUserId.trim() ||
      typeof currency !== 'string' ||
      !currency.trim() ||
      amount === undefined ||
      (reason !== undefined && (typeof reason !== 'string' || reason.length > 300))
    ) {
      res.status(400).json({ success: false, message: 'Valid targetUserId, currency, and amount strings are required' });
      return;
    }

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      res.status(400).json({ success: false, message: 'Amount must be a positive finite number' });
      return;
    }

    const cleanUserId = targetUserId.trim();
    const cleanCurrency = currency.trim().toLowerCase() as CurrencyType;
    const cleanReason = reason?.trim();

    const user = await User.findOne({ userId: cleanUserId });
    if (!user) {
      res.status(404).json({ success: false, message: 'Target user does not exist' });
      return;
    }

    const result = await WalletService.debitWallet({
      userId: cleanUserId,
      currency: cleanCurrency,
      amount: numAmount,
      source: 'ADMIN_DEBIT',
      description: cleanReason || `Admin debit processed by ${req.user!.name} (${req.user!.email})`
    });

    await AuditLog.create({
      actorId: req.user!.userId,
      action: 'ADMIN_WALLET_DEBIT',
      targetUserId: cleanUserId,
      targetType: 'Wallet',
      metadata: { currency: cleanCurrency, amount: numAmount, reason: cleanReason || null }
    });

    res.json({
      success: true,
      message: `Successfully debited ${numAmount} ${cleanCurrency.toUpperCase()} from ${user.name}`,
      wallet: result.wallet,
      transaction: result.transaction
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get('/audit-logs', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const parsedLimit = parseInt(req.query.limit as string, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(200, parsedLimit)) : 50;
    const logs = await AuditLog.find({}).sort({ createdAt: -1 }).limit(limit);
    res.json({ success: true, logs });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to retrieve audit trail' });
  }
});

router.post('/payout-options', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const { name, type, currency, payoutValue, requiredAmount, active, metadata } = body;

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof type !== 'string' ||
      !type.trim() ||
      !payoutValue ||
      !requiredAmount
    ) {
      res.status(400).json({ success: false, message: 'Missing required payout option parameters' });
      return;
    }

    if (currency !== undefined && (typeof currency !== 'string' || !['INR', 'USD', 'EUR'].includes(currency.toUpperCase()))) {
      res.status(400).json({ success: false, message: 'Currency must be one of INR, USD, or EUR' });
      return;
    }

    if (metadata !== undefined && (!isPlainObject(metadata) || hasUnsafeMongoKeys(metadata))) {
      res.status(400).json({ success: false, message: 'Invalid payout metadata object' });
      return;
    }

    const numPayout = Number(payoutValue);
    const numRequired = Number(requiredAmount);
    if (!Number.isFinite(numPayout) || numPayout <= 0 || !Number.isFinite(numRequired) || numRequired < 1) {
      res.status(400).json({ success: false, message: 'payoutValue (> 0) and requiredAmount (>= 1) must be finite numbers' });
      return;
    }

    const cleanName = name.trim();
    const cleanType = type.trim();
    const cleanCurrency = typeof currency === 'string' ? currency.toUpperCase() : 'USD';
    const optionId = `OPT-${cleanType.toUpperCase().replace(/\s+/g, '-')}-${numPayout}-${randomUUID().slice(0, 4)}`;

    const newOption = await PayoutOption.create({
      optionId,
      methodId: `METHOD-${cleanType.toUpperCase().replace(/\s+/g, '-')}`,
      name: cleanName,
      type: cleanType,
      currency: cleanCurrency,
      payoutValue: numPayout,
      requiredAmount: numRequired,
      active: active !== undefined ? Boolean(active) : true,
      metadata: metadata || {}
    });

    await AuditLog.create({
      actorId: req.user!.userId,
      action: 'PAYOUT_OPTION_CREATED',
      targetType: 'PayoutOption',
      referenceId: optionId,
      metadata: { name: cleanName, type: cleanType, requiredAmount: numRequired }
    });

    res.status(201).json({ success: true, option: newOption });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.patch('/payout-options/:id', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const optionId = req.params.id;
    const body = isPlainObject(req.body) ? req.body : {};

    // Strict allowlist prevents mass-assignment of internal keys (_id, optionId, __v) and Mongo operators
    const allowedUpdates: Record<string, any> = {};
    if (typeof body.name === 'string' && body.name.trim()) allowedUpdates.name = body.name.trim();
    if (typeof body.type === 'string' && body.type.trim()) allowedUpdates.type = body.type.trim();
    if (typeof body.currency === 'string' && ['INR', 'USD', 'EUR'].includes(body.currency.toUpperCase())) {
      allowedUpdates.currency = body.currency.toUpperCase();
    }
    if (body.payoutValue !== undefined) {
      const pv = Number(body.payoutValue);
      if (!Number.isFinite(pv) || pv <= 0) {
        res.status(400).json({ success: false, message: 'payoutValue must be a positive finite number' });
        return;
      }
      allowedUpdates.payoutValue = pv;
    }
    if (body.requiredAmount !== undefined) {
      const ra = Number(body.requiredAmount);
      if (!Number.isFinite(ra) || ra < 1) {
        res.status(400).json({ success: false, message: 'requiredAmount must be >= 1' });
        return;
      }
      allowedUpdates.requiredAmount = ra;
    }
    if (typeof body.active === 'boolean') allowedUpdates.active = body.active;
    if (body.eligibility !== undefined) {
      if (!isPlainObject(body.eligibility) || hasUnsafeMongoKeys(body.eligibility)) {
        res.status(400).json({ success: false, message: 'Invalid eligibility object' });
        return;
      }
      allowedUpdates.eligibility = body.eligibility;
    }
    if (body.metadata !== undefined) {
      if (!isPlainObject(body.metadata) || hasUnsafeMongoKeys(body.metadata)) {
        res.status(400).json({ success: false, message: 'Invalid metadata object' });
        return;
      }
      allowedUpdates.metadata = body.metadata;
    }

    if (Object.keys(allowedUpdates).length === 0) {
      res.status(400).json({ success: false, message: 'No valid updatable payout option fields provided' });
      return;
    }

    const option = await PayoutOption.findOneAndUpdate(
      { $or: [{ optionId }, { _id: optionId.match(/^[0-9a-fA-F]{24}$/) ? optionId : null }] },
      { $set: allowedUpdates },
      { returnDocument: 'after' }
    );

    if (!option) {
      res.status(404).json({ success: false, message: 'Payout option not found' });
      return;
    }

    await AuditLog.create({
      actorId: req.user!.userId,
      action: 'PAYOUT_OPTION_UPDATED',
      targetType: 'PayoutOption',
      referenceId: option.optionId,
      metadata: allowedUpdates
    });

    res.json({ success: true, option });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get('/referrals', async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { ReferralService } = await import('../services/referralService.js');
    const overview = await ReferralService.getAdminReferralsOverview();
    res.json({ success: true, ...overview });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message || 'Failed to fetch referrals' });
  }
});

router.get('/analytics', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const startCheck = parseOptionalStringParam(req.query.startDate, 64);
    const endCheck = parseOptionalStringParam(req.query.endDate, 64);
    const currencyCheck = parseOptionalStringParam(req.query.currency, 32);
    const sourceCheck = parseOptionalStringParam(req.query.source, 64);
    const searchCheck = parseOptionalStringParam(req.query.search, 120);

    if (
      !startCheck.valid ||
      !endCheck.valid ||
      !currencyCheck.valid ||
      !sourceCheck.valid ||
      !searchCheck.valid
    ) {
      res.status(400).json({ success: false, message: 'Invalid analytics query parameter format' });
      return;
    }

    const { AnalyticsService } = await import('../services/analyticsService.js');
    const analytics = await AnalyticsService.getAdminAnalytics({
      startDate: startCheck.value,
      endDate: endCheck.value,
      currency: currencyCheck.value || 'ALL',
      source: sourceCheck.value || 'ALL',
      search: searchCheck.value || undefined
    });
    res.json(analytics);
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message || 'Failed to compute analytics' });
  }
});

router.get('/user-conflicts', async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const [users, wallets] = await Promise.all([
      User.find({}).lean(),
      Wallet.find({}).lean()
    ]);

    const emailGroups = new Map<string, typeof users>();
    for (const u of users) {
      const canonicalEmail = (u.email || '').trim().toLowerCase();
      if (!emailGroups.has(canonicalEmail)) emailGroups.set(canonicalEmail, []);
      emailGroups.get(canonicalEmail)!.push(u);
    }

    const duplicateEmails = Array.from(emailGroups.entries())
      .filter(([, list]) => list.length > 1)
      .map(([email, list]) => ({
        canonicalEmail: email,
        count: list.length,
        userIds: list.map((u) => u.userId)
      }));

    const userIdsSet = new Set(users.map((u) => u.userId));
    const walletUserIdsSet = new Set(wallets.map((w) => w.userId));

    const usersWithoutWallets = users
      .filter((u) => !walletUserIdsSet.has(u.userId) && u.role !== 'admin')
      .map((u) => ({ userId: u.userId, email: u.email, role: u.role }));

    const orphanWallets = wallets
      .filter((w) => !userIdsSet.has(w.userId))
      .map((w) => ({ userId: w.userId, ves: w.ves }));

    res.json({
      success: true,
      auditSummary: {
        totalUsersScanned: users.length,
        totalWalletsScanned: wallets.length,
        duplicateEmailsCount: duplicateEmails.length,
        usersWithoutWalletsCount: usersWithoutWallets.length,
        orphanWalletsCount: orphanWallets.length,
        status:
          duplicateEmails.length === 0 && orphanWallets.length === 0
            ? 'CLEAN_IN_SANDBOX'
            : 'REVIEW_REQUIRED'
      },
      duplicateEmails,
      usersWithoutWallets,
      orphanWallets
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message || 'Failed to run user conflict check' });
  }
});

router.get('/db-status', async (_req: AuthRequest, res: Response): Promise<void> => {
  const { getDBStatus } = await import('../db.js');
  res.json({ success: true, database: getDBStatus() });
});

router.post('/db-reconnect', async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { connectDB, getDBStatus } = await import('../db.js');
    await connectDB();
    res.json({ success: true, message: 'Database reconnect attempt completed', database: getDBStatus() });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

export default router;
