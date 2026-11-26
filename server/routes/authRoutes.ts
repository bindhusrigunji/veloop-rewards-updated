import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { User } from '../models/User.js';
import { Wallet } from '../models/Wallet.js';
import { WalletTransaction } from '../models/WalletTransaction.js';
import { JournalEntry } from '../models/JournalEntry.js';
import { Referral } from '../models/Referral.js';
import { AuditLog } from '../models/AuditLog.js';
import { authenticateToken, AuthRequest, JWT_SECRET } from '../middleware/auth.js';
import { rateLimiter } from '../middleware/rateLimiter.js';
import { ReferralService } from '../services/referralService.js';
import { WalletService } from '../services/walletService.js';
import { runInTransaction } from '../utils/dbTransaction.js';
import { hasUnsafeMongoKeys, isPlainObject, validatePasswordStrength } from '../utils/validation.js';

const router = Router();
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const TEMP_LOCKOUT_MS = 15 * 60 * 1000;

function signAuthToken(user: {
  userId: string;
  email: string;
  role: string;
  tokenVersion?: number;
}): string {
  return jwt.sign(
    {
      userId: user.userId,
      email: user.email,
      role: user.role,
      tokenVersion: typeof user.tokenVersion === 'number' ? user.tokenVersion : 0
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

router.post(
  '/register',
  rateLimiter({ windowMs: 60000, maxRequests: 40, namespace: 'auth-register' }),
  async (req, res): Promise<void> => {
    try {
      const body = isPlainObject(req.body) ? req.body : {};
      if (hasUnsafeMongoKeys(body)) {
        res.status(400).json({ success: false, message: 'Invalid request payload' });
        return;
      }

      const { name, email, password, referralCode } = body;

      if (referralCode !== undefined && typeof referralCode !== 'string') {
        res.status(400).json({ success: false, message: 'Referral code must be a valid string' });
        return;
      }

      if (!name || typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
        res.status(400).json({ success: false, message: 'Valid name is required (2-80 characters)' });
        return;
      }

      if (
        !email ||
        typeof email !== 'string' ||
        email.trim().length > 160 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ) {
        res.status(400).json({ success: false, message: 'Valid email address is required' });
        return;
      }

      const passwordCheck = validatePasswordStrength(password);
      if (!passwordCheck.valid) {
        res.status(400).json({ success: false, message: passwordCheck.message });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      const existing = await User.findOne({ email: normalizedEmail });
      if (existing) {
        res.status(409).json({ success: false, message: 'An account with this email already exists' });
        return;
      }

      const trimmedReferralCode =
        typeof referralCode === 'string' && referralCode.trim().length > 0
          ? referralCode.trim().toUpperCase()
          : undefined;

      // Pre-validate referral attribution before mutating DB records
      if (trimmedReferralCode) {
        try {
          await ReferralService.verifyAttributionEligibility({
            referralCode: trimmedReferralCode,
            refereeEmail: normalizedEmail
          });
        } catch (refErr: any) {
          res.status(400).json({ success: false, message: refErr.message });
          return;
        }
      }

      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password, salt);
      const userId = `USR-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
      const ownReferralCode = await ReferralService.generateUniqueReferralCode(name);

      const { result: newUser } = await runInTransaction(async ({ session, transactional }) => {
        const userPayload = {
          userId,
          name: name.trim(),
          email: normalizedEmail,
          passwordHash,
          role: 'user' as const,
          accountStatus: 'active' as const,
          referralCode: ownReferralCode,
          tokenVersion: 0,
          failedLoginAttempts: 0,
          lockUntil: null
        };

        const createdUser = session
          ? (await User.create([userPayload], { session }))[0]
          : await User.create(userPayload);

        try {
          await WalletService.getWallet(userId, session);

          // Record starter balances via double-entry ledger + balanced JournalEntry pairs
          const starterGrants: Array<{ currency: 'ves' | 'gems' | 'tokens' | 'spins'; amount: number; label: string }> = [
            { currency: 'ves', amount: 1000, label: '+1,000 VEs' },
            { currency: 'gems', amount: 10, label: '+10 Gems' },
            { currency: 'tokens', amount: 50, label: '+50 Tokens' },
            { currency: 'spins', amount: 2, label: '+2 Spins' }
          ];

          for (const grant of starterGrants) {
            await WalletService.creditWallet({
              userId,
              currency: grant.currency,
              amount: grant.amount,
              source: 'BONUS',
              referenceId: userId,
              referenceType: 'SIGNUP_BONUS',
              description: `Welcome starter bonus (${grant.label})`,
              session
            });
          }

          if (trimmedReferralCode) {
            await ReferralService.attributeSignup({
              newUser: createdUser,
              referralCode: trimmedReferralCode,
              session
            });
          }

          const auditPayload = {
            actorId: userId,
            action: 'USER_REGISTERED',
            targetUserId: userId,
            targetType: 'User',
            metadata: {
              email: normalizedEmail,
              referralCodeUsed: trimmedReferralCode || null
            }
          };

          if (session) {
            await AuditLog.create([auditPayload], { session });
          } else {
            await AuditLog.create(auditPayload);
          }

          return createdUser;
        } catch (err) {
          if (!transactional) {
            await Promise.all([
              JournalEntry.deleteMany({ userId }),
              WalletTransaction.deleteMany({ userId }),
              Wallet.deleteOne({ userId }),
              Referral.deleteMany({ refereeUserId: userId }),
              User.deleteOne({ userId })
            ]).catch(() => undefined);
          }
          throw err;
        }
      });

      const token = signAuthToken(newUser);

      res.status(201).json({
        success: true,
        message: 'Account registered successfully',
        token,
        user: {
          userId: newUser.userId,
          name: newUser.name,
          email: newUser.email,
          role: newUser.role,
          accountStatus: newUser.accountStatus,
          referralCode: newUser.referralCode,
          referredByUserId: newUser.referredByUserId
        }
      });
    } catch (err: any) {
      console.log('Registration error:', err.message);
      res.status(500).json({ success: false, message: 'Failed to complete registration' });
    }
  }
);

router.post(
  '/login',
  rateLimiter({ windowMs: 60000, maxRequests: 20, namespace: 'auth-login', message: 'Too many login attempts, please try again later' }),
  async (req, res): Promise<void> => {
    try {
      const body = isPlainObject(req.body) ? req.body : {};
      if (hasUnsafeMongoKeys(body)) {
        res.status(400).json({ success: false, message: 'Valid email and password strings are required' });
        return;
      }

      const { email, password } = body;

      if (
        !email ||
        !password ||
        typeof email !== 'string' ||
        typeof password !== 'string' ||
        email.trim().length > 160 ||
        password.length > 128
      ) {
        res.status(400).json({ success: false, message: 'Valid email and password strings are required' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      const user = await User.findOne({ email: normalizedEmail });
      if (!user) {
        res.status(401).json({ success: false, message: 'Invalid email or password' });
        return;
      }

      if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
        const retryMinutes = Math.max(1, Math.ceil((user.lockUntil.getTime() - Date.now()) / 60000));
        res.status(423).json({
          success: false,
          message: `Account temporarily locked due to repeated failed login attempts. Try again in ${retryMinutes} minute(s).`
        });
        return;
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        const nextAttempts = (user.failedLoginAttempts || 0) + 1;
        const lockUntil = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS ? new Date(Date.now() + TEMP_LOCKOUT_MS) : null;
        await User.updateOne(
          { userId: user.userId },
          {
            $set: {
              failedLoginAttempts: nextAttempts,
              lockUntil
            }
          }
        );

        if (lockUntil) {
          await AuditLog.create({
            actorId: user.userId,
            action: 'AUTH_TEMPORARY_LOCKOUT',
            targetUserId: user.userId,
            targetType: 'User',
            metadata: { failedLoginAttempts: nextAttempts, lockMinutes: 15 }
          });
          res.status(423).json({
            success: false,
            message: 'Too many failed login attempts. Account temporarily locked for 15 minutes.'
          });
          return;
        }

        res.status(401).json({ success: false, message: 'Invalid email or password' });
        return;
      }

      if (user.accountStatus !== 'active') {
        res.status(403).json({
          success: false,
          message: `Account is ${user.accountStatus}. Please contact support.`
        });
        return;
      }

      if ((user.failedLoginAttempts || 0) > 0 || user.lockUntil) {
        await User.updateOne(
          { userId: user.userId },
          { $set: { failedLoginAttempts: 0, lockUntil: null } }
        );
      }

      const referralCode = user.referralCode || (await ReferralService.ensureUserReferralCode(user.userId));
      const token = signAuthToken(user);

      res.json({
        success: true,
        message: 'Logged in successfully',
        token,
        user: {
          userId: user.userId,
          name: user.name,
          email: user.email,
          role: user.role,
          accountStatus: user.accountStatus,
          referralCode,
          referredByUserId: user.referredByUserId
        }
      });
    } catch (err: any) {
      console.log('Login error:', err.message);
      res.status(500).json({ success: false, message: 'Authentication server error' });
    }
  }
);

// Non-production evaluation sandbox helper: avoids bundling passwords into frontend assets
router.post(
  '/demo-login',
  rateLimiter({ windowMs: 60000, maxRequests: 20, namespace: 'auth-demo-login' }),
  async (req, res): Promise<void> => {
    if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_LOGIN === 'false') {
      res.status(403).json({
        success: false,
        message: 'Quick demo login is disabled in production builds'
      });
      return;
    }

    try {
      const body = isPlainObject(req.body) ? req.body : {};
      const role = body.role === 'admin' ? 'admin' : 'user';
      const targetEmail = role === 'admin' ? 'admin@veloop.test' : 'demo@veloop.test';

      const user = await User.findOne({ email: targetEmail });
      if (!user) {
        res.status(404).json({ success: false, message: 'Sandbox demo account is not seeded' });
        return;
      }

      if (user.accountStatus !== 'active') {
        res.status(403).json({
          success: false,
          message: `Account is ${user.accountStatus}. Please contact support.`
        });
        return;
      }

      const referralCode = user.referralCode || (await ReferralService.ensureUserReferralCode(user.userId));
      const token = signAuthToken(user);

      res.json({
        success: true,
        message: 'Signed in to evaluation sandbox',
        token,
        user: {
          userId: user.userId,
          name: user.name,
          email: user.email,
          role: user.role,
          accountStatus: user.accountStatus,
          referralCode,
          referredByUserId: user.referredByUserId
        }
      });
    } catch {
      res.status(500).json({ success: false, message: 'Sandbox authentication error' });
    }
  }
);

router.post(
  '/logout',
  authenticateToken,
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const userId = req.user!.userId;
      await User.updateOne({ userId }, { $inc: { tokenVersion: 1 } });
      await AuditLog.create({
        actorId: userId,
        action: 'USER_LOGOUT_TOKEN_REVOKED',
        targetUserId: userId,
        targetType: 'User'
      });
      res.json({ success: true, message: 'Session terminated and token revoked' });
    } catch {
      res.status(500).json({ success: false, message: 'Failed to revoke session' });
    }
  }
);

router.post(
  '/change-password',
  authenticateToken,
  rateLimiter({ windowMs: 60000, maxRequests: 10, namespace: 'auth-change-password' }),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const body = isPlainObject(req.body) ? req.body : {};
      if (hasUnsafeMongoKeys(body)) {
        res.status(400).json({ success: false, message: 'Invalid request payload' });
        return;
      }

      const { currentPassword, newPassword } = body;
      if (typeof currentPassword !== 'string' || !currentPassword) {
        res.status(400).json({ success: false, message: 'Current password is required' });
        return;
      }

      const strengthCheck = validatePasswordStrength(newPassword);
      if (!strengthCheck.valid) {
        res.status(400).json({ success: false, message: strengthCheck.message });
        return;
      }

      const user = req.user!;
      const matches = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!matches) {
        res.status(401).json({ success: false, message: 'Current password is incorrect' });
        return;
      }

      const passwordHash = await bcrypt.hash(newPassword, 10);
      const updatedUser = await User.findOneAndUpdate(
        { userId: user.userId },
        {
          $set: { passwordHash, failedLoginAttempts: 0, lockUntil: null },
          $inc: { tokenVersion: 1 }
        },
        { returnDocument: 'after' }
      );

      if (!updatedUser) {
        res.status(404).json({ success: false, message: 'User not found' });
        return;
      }

      await AuditLog.create({
        actorId: user.userId,
        action: 'USER_PASSWORD_CHANGED',
        targetUserId: user.userId,
        targetType: 'User'
      });

      const token = signAuthToken(updatedUser);
      res.json({
        success: true,
        message: 'Password updated and previous sessions revoked',
        token
      });
    } catch {
      res.status(500).json({ success: false, message: 'Failed to update password' });
    }
  }
);

router.get('/me', authenticateToken, async (req: AuthRequest, res: Response): Promise<void> => {
  const user = req.user!;
  const referralCode = user.referralCode || (await ReferralService.ensureUserReferralCode(user.userId));
  res.json({
    success: true,
    user: {
      userId: user.userId,
      name: user.name,
      email: user.email,
      role: user.role,
      accountStatus: user.accountStatus,
      referralCode,
      referredByUserId: user.referredByUserId
    }
  });
});

export default router;
