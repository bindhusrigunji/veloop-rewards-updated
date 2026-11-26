import mongoose, { ClientSession } from 'mongoose';
import { getSupportsTransactions } from '../db.js';

export interface TransactionContext {
  session?: ClientSession;
  transactional: boolean;
}

export function isTransactionUnsupportedError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return (
    err?.code === 20 ||
    msg.includes('transaction numbers are only allowed on a replica set member') ||
    msg.includes('does not support transactions')
  );
}

export async function runInTransaction<T>(
  work: (ctx: TransactionContext) => Promise<T>
): Promise<{ result: T; transactional: boolean }> {
  if (!getSupportsTransactions()) {
    const result = await work({ session: undefined, transactional: false });
    return { result, transactional: false };
  }

  const session = await mongoose.startSession();
  try {
    let output!: T;
    await session.withTransaction(async () => {
      output = await work({ session, transactional: true });
    });
    return { result: output, transactional: true };
  } catch (err: any) {
    if (isTransactionUnsupportedError(err)) {
      const result = await work({ session: undefined, transactional: false });
      return { result, transactional: false };
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
