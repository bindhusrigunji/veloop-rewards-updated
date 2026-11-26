import { randomUUID } from 'crypto';
import { ClientSession } from 'mongoose';
import {
  JournalEntry,
  IJournalEntry,
  JournalAccountType,
  JournalSide
} from '../models/JournalEntry.js';
import { CurrencyType } from '../models/Wallet.js';
import { TransactionSource, TransactionType } from '../models/WalletTransaction.js';

export interface JournalLegInput {
  accountId: string;
  accountType: JournalAccountType;
  userId?: string;
  currency: CurrencyType;
  side: JournalSide;
  amount: number;
  source: TransactionSource | string;
  referenceId?: string;
  referenceType?: string;
  transactionId?: string;
  description: string;
}

export function resolveCounterpartyAccount(source: TransactionSource | string): {
  accountId: string;
  accountType: JournalAccountType;
} {
  switch (source) {
    case 'WITHDRAWAL':
    case 'REFUND':
      return { accountId: 'PLATFORM:ESCROW_LIABILITY', accountType: 'PLATFORM_ESCROW' };
    case 'ADMIN_CREDIT':
    case 'ADMIN_DEBIT':
    case 'CORRECTION':
      return { accountId: 'PLATFORM:ADMIN_TREASURY', accountType: 'PLATFORM_TREASURY' };
    case 'GAME_REWARD':
      return { accountId: 'PLATFORM:GAME_POOL', accountType: 'PLATFORM_GAME_POOL' };
    default:
      return { accountId: 'PLATFORM:REWARD_ISSUANCE', accountType: 'PLATFORM_ISSUANCE' };
  }
}

export class JournalService {
  static generateJournalGroupId(): string {
    return `JRN-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
  }

  static assertGroupBalancedPerCurrency(legs: JournalLegInput[]): void {
    if (!Array.isArray(legs) || legs.length < 2) {
      throw new Error('Double-entry journal group requires at least 2 legs (DEBIT and CREDIT)');
    }

    const perCurrency = new Map<string, { debit: number; credit: number; debitCount: number; creditCount: number }>();

    for (const leg of legs) {
      if (typeof leg.amount !== 'number' || !Number.isFinite(leg.amount) || leg.amount <= 0) {
        throw new Error('Every journal leg must have a positive finite amount');
      }
      if (!perCurrency.has(leg.currency)) {
        perCurrency.set(leg.currency, { debit: 0, credit: 0, debitCount: 0, creditCount: 0 });
      }
      const tally = perCurrency.get(leg.currency)!;
      if (leg.side === 'DEBIT') {
        tally.debit += leg.amount;
        tally.debitCount += 1;
      } else {
        tally.credit += leg.amount;
        tally.creditCount += 1;
      }
    }

    for (const [currency, tally] of perCurrency.entries()) {
      if (tally.debitCount === 0 || tally.creditCount === 0) {
        throw new Error(`Journal group must contain both DEBIT and CREDIT legs for ${currency}`);
      }
      if (Math.abs(tally.debit - tally.credit) > 1e-9) {
        throw new Error(
          `Unbalanced journal group for ${currency}: debit=${tally.debit}, credit=${tally.credit}`
        );
      }
    }
  }

  static async postJournalGroup(
    legs: JournalLegInput[],
    options: { journalGroupId?: string; session?: ClientSession } = {}
  ): Promise<{ journalGroupId: string; entries: IJournalEntry[] }> {
    this.assertGroupBalancedPerCurrency(legs);
    const journalGroupId = options.journalGroupId || this.generateJournalGroupId();

    const docs = legs.map((leg, index) => ({
      entryId: `JENT-${Date.now()}-${index + 1}-${randomUUID().slice(0, 6).toUpperCase()}`,
      journalGroupId,
      transactionId: leg.transactionId,
      accountId: leg.accountId,
      accountType: leg.accountType,
      userId: leg.userId,
      currency: leg.currency,
      side: leg.side,
      amount: leg.amount,
      source: leg.source,
      referenceId: leg.referenceId,
      referenceType: leg.referenceType,
      description: leg.description
    }));

    const entries = await JournalEntry.insertMany(
      docs,
      options.session ? { session: options.session } : {}
    );

    return { journalGroupId, entries };
  }

  static buildWalletTransactionLegs(params: {
    userId: string;
    currency: CurrencyType;
    type: TransactionType;
    amount: number;
    source: TransactionSource;
    referenceId?: string;
    referenceType?: string;
    transactionId: string;
    description: string;
  }): JournalLegInput[] {
    const counterparty = resolveCounterpartyAccount(params.source);
    const userSide: JournalSide = params.type === 'CREDIT' ? 'CREDIT' : 'DEBIT';
    const platformSide: JournalSide = params.type === 'CREDIT' ? 'DEBIT' : 'CREDIT';

    return [
      {
        accountId: `USER:${params.userId}`,
        accountType: 'USER_WALLET',
        userId: params.userId,
        currency: params.currency,
        side: userSide,
        amount: params.amount,
        source: params.source,
        referenceId: params.referenceId,
        referenceType: params.referenceType,
        transactionId: params.transactionId,
        description: params.description
      },
      {
        accountId: counterparty.accountId,
        accountType: counterparty.accountType,
        currency: params.currency,
        side: platformSide,
        amount: params.amount,
        source: params.source,
        referenceId: params.referenceId,
        referenceType: params.referenceType,
        transactionId: params.transactionId,
        description: `${counterparty.accountId} counter-entry: ${params.description}`
      }
    ];
  }

  static async verifyJournalGroupBalance(journalGroupId: string): Promise<{
    journalGroupId: string;
    balanced: boolean;
    entryCount: number;
    byCurrency: Record<string, { debit: number; credit: number; diff: number }>;
  }> {
    const entries = await JournalEntry.find({ journalGroupId }).lean();
    const byCurrency: Record<string, { debit: number; credit: number; diff: number }> = {};

    for (const e of entries) {
      if (!byCurrency[e.currency]) {
        byCurrency[e.currency] = { debit: 0, credit: 0, diff: 0 };
      }
      if (e.side === 'DEBIT') {
        byCurrency[e.currency].debit += e.amount;
      } else {
        byCurrency[e.currency].credit += e.amount;
      }
    }

    let balanced = entries.length >= 2;
    for (const cur of Object.keys(byCurrency)) {
      const item = byCurrency[cur];
      item.diff = item.debit - item.credit;
      if (item.debit <= 0 || item.credit <= 0 || Math.abs(item.diff) > 1e-9) {
        balanced = false;
      }
    }

    return {
      journalGroupId,
      balanced,
      entryCount: entries.length,
      byCurrency
    };
  }
}
