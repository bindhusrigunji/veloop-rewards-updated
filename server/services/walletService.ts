import { randomUUID } from 'crypto';
import { ClientSession } from 'mongoose';
import { Wallet, IWallet, CurrencyType } from '../models/Wallet.js';
import {
  WalletTransaction,
  IWalletTransaction,
  TransactionType,
  TransactionSource,
  TransactionStatus
} from '../models/WalletTransaction.js';
import { JournalEntry } from '../models/JournalEntry.js';
import { JournalService } from './journalService.js';
import { getSupportsTransactions } from '../db.js';
import { runInTransaction } from '../utils/dbTransaction.js';

export interface CreditDebitParams {
  userId: string;
  currency: CurrencyType;
  amount: number;
  source: TransactionSource;
  description?: string;
  referenceId?: string;
  referenceType?: string;
  journalGroupId?: string;
  metadata?: Record<string, any>;
  session?: ClientSession;
}

const VALID_CURRENCIES = new Set<CurrencyType>(['ves', 'sves', 'gems', 'tokens', 'spins']);

function assertValidCurrency(currency: string): asserts currency is CurrencyType {
  if (!VALID_CURRENCIES.has(currency as CurrencyType)) {
    throw new Error(`Invalid currency: ${String(currency)}. Must be one of ves, sves, gems, tokens, spins`);
  }
}

export class WalletService {
  static async getWallet(userId: string, session?: ClientSession): Promise<IWallet> {
    try {
      const wallet = await Wallet.findOneAndUpdate(
        { userId },
        {
          $setOnInsert: {
            userId,
            ves: 0,
            sves: 0,
            gems: 0,
            tokens: 0,
            spins: 0
          }
        },
        {
          upsert: true,
          returnDocument: 'after',
          setDefaultsOnInsert: true,
          ...(session ? { session } : {})
        }
      );
      if (wallet) return wallet;
    } catch (err: any) {
      if (err?.code !== 11000) {
        throw err;
      }
    }

    const existing = await Wallet.findOne({ userId }).session(session ?? null);
    if (!existing) {
      throw new Error(`Failed to resolve wallet for user ${userId}`);
    }
    return existing;
  }

  static async validateBalance(
    userId: string,
    currency: CurrencyType,
    requiredAmount: number,
    session?: ClientSession
  ): Promise<boolean> {
    assertValidCurrency(currency);
    if (typeof requiredAmount !== 'number' || !Number.isFinite(requiredAmount)) {
      return false;
    }
    if (requiredAmount <= 0) return true;
    const wallet = await this.getWallet(userId, session);
    return wallet[currency] >= requiredAmount;
  }

  static async creditWallet(params: CreditDebitParams): Promise<{
    wallet: IWallet;
    transaction: IWalletTransaction;
  }> {
    const {
      userId,
      currency,
      amount,
      source,
      description,
      referenceId,
      referenceType,
      metadata,
      session
    } = params;

    assertValidCurrency(currency);
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      throw new Error('Credit amount must be a positive finite number');
    }

    if (!session && getSupportsTransactions()) {
      const { result } = await runInTransaction(async ({ session: txSession }) =>
        this.creditWallet({ ...params, session: txSession })
      );
      return result;
    }

    await this.getWallet(userId, session);

    const updatedWallet = await Wallet.findOneAndUpdate(
      { userId },
      { $inc: { [currency]: amount } },
      {
        returnDocument: 'after',
        ...(session ? { session } : {})
      }
    );

    if (!updatedWallet) {
      throw new Error(`Failed to credit wallet for user ${userId}`);
    }

    const balanceAfter = updatedWallet[currency];
    const balanceBefore = balanceAfter - amount;
    const resolvedDesc = description || `${source} credit (+${amount} ${currency.toUpperCase()})`;
    const journalGroupId = params.journalGroupId || JournalService.generateJournalGroupId();

    let createdTransaction: IWalletTransaction | null = null;
    try {
      createdTransaction = await this.createLedgerEntry({
        userId,
        currency,
        type: 'CREDIT',
        amount,
        balanceBefore,
        balanceAfter,
        source,
        status: 'COMPLETED',
        description: resolvedDesc,
        referenceId,
        referenceType,
        journalGroupId,
        metadata,
        session
      });

      const legs = JournalService.buildWalletTransactionLegs({
        userId,
        currency,
        type: 'CREDIT',
        amount,
        source,
        referenceId,
        referenceType,
        transactionId: createdTransaction.transactionId,
        description: resolvedDesc
      });

      await JournalService.postJournalGroup(legs, { journalGroupId, session });
    } catch (ledgerErr) {
      // Compensate in standalone/non-transactional mode so wallet balance and ledger never drift
      if (!session) {
        await JournalEntry.deleteMany({ journalGroupId }).catch(() => undefined);
        if (createdTransaction) {
          await WalletTransaction.deleteOne({ transactionId: createdTransaction.transactionId }).catch(() => undefined);
        }
        await Wallet.findOneAndUpdate(
          { userId, [currency]: { $gte: amount } },
          { $inc: { [currency]: -amount } }
        ).catch(() => undefined);
      }
      throw ledgerErr;
    }

    return { wallet: updatedWallet, transaction: createdTransaction };
  }

  static async debitWallet(params: CreditDebitParams): Promise<{
    wallet: IWallet;
    transaction: IWalletTransaction;
  }> {
    const {
      userId,
      currency,
      amount,
      source,
      description,
      referenceId,
      referenceType,
      metadata,
      session
    } = params;

    assertValidCurrency(currency);
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      throw new Error('Debit amount must be a positive finite number');
    }

    if (!session && getSupportsTransactions()) {
      const { result } = await runInTransaction(async ({ session: txSession }) =>
        this.debitWallet({ ...params, session: txSession })
      );
      return result;
    }

    const updatedWallet = await Wallet.findOneAndUpdate(
      { userId, [currency]: { $gte: amount } },
      { $inc: { [currency]: -amount } },
      {
        returnDocument: 'after',
        ...(session ? { session } : {})
      }
    );

    if (!updatedWallet) {
      const current = await Wallet.findOne({ userId }).session(session ?? null);
      const currentBal = current ? current[currency] : 0;
      throw new Error(
        `Insufficient ${currency.toUpperCase()} balance: required ${amount}, available ${currentBal}`
      );
    }

    const balanceAfter = updatedWallet[currency];
    const balanceBefore = balanceAfter + amount;
    const resolvedDesc = description || `${source} debit (-${amount} ${currency.toUpperCase()})`;
    const journalGroupId = params.journalGroupId || JournalService.generateJournalGroupId();

    let createdTransaction: IWalletTransaction | null = null;
    try {
      createdTransaction = await this.createLedgerEntry({
        userId,
        currency,
        type: 'DEBIT',
        amount,
        balanceBefore,
        balanceAfter,
        source,
        status: 'COMPLETED',
        description: resolvedDesc,
        referenceId,
        referenceType,
        journalGroupId,
        metadata,
        session
      });

      const legs = JournalService.buildWalletTransactionLegs({
        userId,
        currency,
        type: 'DEBIT',
        amount,
        source,
        referenceId,
        referenceType,
        transactionId: createdTransaction.transactionId,
        description: resolvedDesc
      });

      await JournalService.postJournalGroup(legs, { journalGroupId, session });
    } catch (ledgerErr) {
      if (!session) {
        await JournalEntry.deleteMany({ journalGroupId }).catch(() => undefined);
        if (createdTransaction) {
          await WalletTransaction.deleteOne({ transactionId: createdTransaction.transactionId }).catch(() => undefined);
        }
        await Wallet.findOneAndUpdate(
          { userId },
          { $inc: { [currency]: amount } }
        ).catch(() => undefined);
      }
      throw ledgerErr;
    }

    return { wallet: updatedWallet, transaction: createdTransaction };
  }

  static async createLedgerEntry(entry: {
    userId: string;
    currency: CurrencyType;
    type: TransactionType;
    amount: number;
    balanceBefore: number;
    balanceAfter: number;
    source: TransactionSource;
    status: TransactionStatus;
    description: string;
    referenceId?: string;
    referenceType?: string;
    journalGroupId?: string;
    metadata?: Record<string, any>;
    session?: ClientSession;
  }): Promise<IWalletTransaction> {
    const transactionId = `TXN-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const { session, ...rest } = entry;

    if (session) {
      const [record] = await WalletTransaction.create(
        [
          {
            transactionId,
            ...rest
          }
        ],
        { session }
      );
      return record;
    }

    const record = await WalletTransaction.create({
      transactionId,
      ...rest
    });

    return record;
  }

  static async getTransactions(
    userId: string,
    options: {
      page?: number;
      limit?: number;
      currency?: string;
      type?: string;
      source?: string;
    } = {}
  ): Promise<{
    transactions: IWalletTransaction[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    const page = Math.max(1, options.page || 1);
    const limit = Math.max(1, Math.min(100, options.limit || 20));
    const skip = (page - 1) * limit;

    const query: Record<string, any> = { userId };
    if (options.currency && options.currency !== 'ALL') {
      query.currency = options.currency.toLowerCase();
    }
    if (options.type && options.type !== 'ALL') {
      query.type = options.type.toUpperCase();
    }
    if (options.source && options.source !== 'ALL') {
      query.source = options.source;
    }

    const [transactions, total] = await Promise.all([
      WalletTransaction.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      WalletTransaction.countDocuments(query)
    ]);

    return {
      transactions,
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1
    };
  }
}
