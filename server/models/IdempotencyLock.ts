import mongoose, { Schema, Document } from 'mongoose';

export type IdempotencyLockStatus = 'IN_PROGRESS' | 'COMPLETED';

export interface IIdempotencyLock extends Document {
  lockKey: string;
  userId: string;
  scope: 'WITHDRAWAL';
  key: string;
  status: IdempotencyLockStatus;
  withdrawalId?: string;
  createdAt: Date;
}

const IdempotencyLockSchema: Schema = new Schema({
  lockKey: { type: String, required: true, unique: true, index: true },
  userId: { type: String, required: true, index: true },
  scope: { type: String, required: true, enum: ['WITHDRAWAL'] },
  key: { type: String, required: true },
  status: {
    type: String,
    required: true,
    enum: ['IN_PROGRESS', 'COMPLETED'],
    default: 'IN_PROGRESS'
  },
  withdrawalId: { type: String },
  createdAt: { type: Date, default: Date.now, expires: 86400 }
});

export const IdempotencyLock = mongoose.model<IIdempotencyLock>(
  'IdempotencyLock',
  IdempotencyLockSchema
);
