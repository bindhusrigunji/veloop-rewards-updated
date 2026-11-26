import mongoose, { Schema, Document } from 'mongoose';
import { CurrencyType } from './Wallet.js';

export type JournalSide = 'DEBIT' | 'CREDIT';
export type JournalAccountType =
  | 'USER_WALLET'
  | 'PLATFORM_ISSUANCE'
  | 'PLATFORM_ESCROW'
  | 'PLATFORM_TREASURY'
  | 'PLATFORM_GAME_POOL';

export interface IJournalEntry extends Document {
  entryId: string;
  journalGroupId: string;
  transactionId?: string;
  accountId: string;
  accountType: JournalAccountType;
  userId?: string;
  currency: CurrencyType;
  side: JournalSide;
  amount: number;
  source: string;
  referenceId?: string;
  referenceType?: string;
  description: string;
  createdAt: Date;
  updatedAt: Date;
}

const JournalEntrySchema: Schema = new Schema(
  {
    entryId: { type: String, required: true, unique: true, index: true },
    journalGroupId: { type: String, required: true, index: true },
    transactionId: { type: String, index: true },
    accountId: { type: String, required: true, index: true },
    accountType: {
      type: String,
      required: true,
      enum: [
        'USER_WALLET',
        'PLATFORM_ISSUANCE',
        'PLATFORM_ESCROW',
        'PLATFORM_TREASURY',
        'PLATFORM_GAME_POOL'
      ]
    },
    userId: { type: String, index: true },
    currency: {
      type: String,
      required: true,
      enum: ['ves', 'sves', 'gems', 'tokens', 'spins'],
      index: true
    },
    side: { type: String, required: true, enum: ['DEBIT', 'CREDIT'] },
    amount: { type: Number, required: true, min: 0 },
    source: { type: String, required: true, index: true },
    referenceId: { type: String, index: true },
    referenceType: { type: String },
    description: { type: String, required: true }
  },
  {
    timestamps: true
  }
);

JournalEntrySchema.index({ journalGroupId: 1, currency: 1 });
JournalEntrySchema.index({ accountId: 1, createdAt: -1 });

export const JournalEntry = mongoose.model<IJournalEntry>('JournalEntry', JournalEntrySchema);
