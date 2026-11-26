import { randomUUID } from 'crypto';
import { PayoutOption, IPayoutOption } from '../models/PayoutOption.js';
import { Withdrawal, IWithdrawal } from '../models/Withdrawal.js';
import { WalletTransaction } from '../models/WalletTransaction.js';
import { JournalEntry } from '../models/JournalEntry.js';
import { Wallet } from '../models/Wallet.js';
import { IdempotencyLock } from '../models/IdempotencyLock.js';
import { AuditLog } from '../models/AuditLog.js';
import { WalletService } from './walletService.js';
import { defaultPaymentProvider } from './paymentProvider.js';
import { getSupportsTransactions } from '../db.js';
import { runInTransaction } from '../utils/dbTransaction.js';

export interface CreateWithdrawalDTO {
  userId: string;
  optionId: string;
  payoutDetails: string | Record<string, any>;
  idempotencyKey?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isDuplicateKeyError(err: any): boolean {
  if (!err) return false;
  if (err.code === 11000) return true;
  if (err.cause?.code === 11000) return true;
  return String(err.message || '').includes('E11000');
}

async function waitForWinningWithdrawal(
  userId: string,
  idempotencyKey: string,
  checkLockKey?: string
): Promise<IWithdrawal | null> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const existing = await Withdrawal.findOne({ userId, idempotencyKey });
    if (existing) {
      return existing;
    }
    if (checkLockKey) {
      const lockStillActive = await IdempotencyLock.exists({ lockKey: checkLockKey });
      if (!lockStillActive) {
        const finalCheck = await Withdrawal.findOne({ userId, idempotencyKey });
        return finalCheck || null;
      }
    }
    await sleep(25);
  }
  return Withdrawal.findOne({ userId, idempotencyKey });
}

export class PayoutService {
  static async getActiveMethods() {
    const options = await PayoutOption.find({ active: true });
    const methodMap = new Map<string, { methodId: string; name: string; type: string; count: number }>();

    for (const opt of options) {
      if (!methodMap.has(opt.type)) {
        methodMap.set(opt.type, {
          methodId: opt.methodId,
          name: opt.type,
          type: opt.type,
          count: 1
        });
      } else {
        const item = methodMap.get(opt.type)!;
        item.count++;
      }
    }

    return Array.from(methodMap.values());
  }

  static async getOptionsForMethod(methodType?: string): Promise<IPayoutOption[]> {
    const filter: Record<string, any> = { active: true };
    if (methodType && methodType !== 'ALL') {
      const escaped = methodType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.type = new RegExp(`^${escaped}$`, 'i');
    }
    return PayoutOption.find(filter).sort({ requiredAmount: 1 });
  }

  static validatePayoutDetails(type: string, details: any): Record<string, any> {
    return defaultPaymentProvider.validateBeneficiary(type, details);
  }

  static async requestWithdrawal(dto: CreateWithdrawalDTO): Promise<IWithdrawal> {
    const { userId, optionId, payoutDetails } = dto;
    const normalizedIdempotencyKey =
      typeof dto.idempotencyKey === 'string' && dto.idempotencyKey.trim().length > 0
        ? dto.idempotencyKey.trim()
        : undefined;

    if (normalizedIdempotencyKey) {
      const existing = await Withdrawal.findOne({
        idempotencyKey: normalizedIdempotencyKey,
        userId
      });
      if (existing) {
        await AuditLog.create({
          actorId: userId,
          action: 'WITHDRAWAL_IDEMPOTENCY_REPLAY',
          targetUserId: userId,
          targetType: 'Withdrawal',
          referenceId: existing.withdrawalId,
          metadata: { optionId, concurrentRace: false }
        });
        return existing;
      }
    }

    const option = await PayoutOption.findOne({ optionId });
    if (!option) {
      throw new Error(`Invalid payout option selected: ${optionId}`);
    }
    if (!option.active) {
      throw new Error(`The selected payout option (${option.name}) is currently unavailable`);
    }

    const validatedDetails = this.validatePayoutDetails(option.type, payoutDetails);
    const withdrawalId = `WTH-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;

    // Replica-Set / Atlas Transaction Path
    if (getSupportsTransactions()) {
      try {
        const { result } = await runInTransaction(async ({ session }) => {
          if (normalizedIdempotencyKey) {
            const existingInTx = await Withdrawal.findOne({
              userId,
              idempotencyKey: normalizedIdempotencyKey
            }).session(session ?? null);
            if (existingInTx) {
              return { withdrawal: existingInTx, replayed: true };
            }
          }

          const debitResult = await WalletService.debitWallet({
            userId,
            currency: 'ves',
            amount: option.requiredAmount,
            source: 'WITHDRAWAL',
            description: `Withdrawal request for ${option.name} (${option.currency} ${option.payoutValue})`,
            referenceId: withdrawalId,
            referenceType: 'WITHDRAWAL',
            metadata: {
              optionId: option.optionId,
              method: option.type,
              payoutAmount: option.payoutValue,
              payoutCurrency: option.currency
            },
            session
          });

          const docPayload = {
            withdrawalId,
            userId,
            method: option.type,
            optionId: option.optionId,
            currency: 'ves',
            payoutCurrency: option.currency,
            currencyAmount: option.requiredAmount,
            payoutAmount: option.payoutValue,
            payoutDetails: validatedDetails,
            status: 'PENDING' as const,
            transactionId: debitResult.transaction.transactionId,
            ...(normalizedIdempotencyKey ? { idempotencyKey: normalizedIdempotencyKey } : {}),
            providerMode: defaultPaymentProvider.mode,
            requestedAt: new Date()
          };

          const [withdrawal] = session
            ? await Withdrawal.create([docPayload], { session })
            : [await Withdrawal.create(docPayload)];

          const auditPayload = {
            actorId: userId,
            action: 'WITHDRAWAL_REQUESTED',
            targetUserId: userId,
            targetType: 'Withdrawal',
            referenceId: withdrawalId,
            metadata: {
              currencyAmount: option.requiredAmount,
              payoutAmount: option.payoutValue,
              payoutCurrency: option.currency,
              method: option.type,
              providerMode: defaultPaymentProvider.mode
            }
          };

          if (session) {
            await AuditLog.create([auditPayload], { session });
          } else {
            await AuditLog.create(auditPayload);
          }

          return { withdrawal, replayed: false };
        });

        if (result.replayed) {
          await AuditLog.create({
            actorId: userId,
            action: 'WITHDRAWAL_IDEMPOTENCY_REPLAY',
            targetUserId: userId,
            targetType: 'Withdrawal',
            referenceId: result.withdrawal.withdrawalId,
            metadata: { optionId, concurrentRace: true }
          });
        }

        return result.withdrawal;
      } catch (txErr: any) {
        // Losing transaction was aborted cleanly by MongoDB; fetch winner outside aborted session
        if (normalizedIdempotencyKey && isDuplicateKeyError(txErr)) {
          const winner = await waitForWinningWithdrawal(userId, normalizedIdempotencyKey);
          if (winner) {
            await AuditLog.create({
              actorId: userId,
              action: 'WITHDRAWAL_IDEMPOTENCY_REPLAY',
              targetUserId: userId,
              targetType: 'Withdrawal',
              referenceId: winner.withdrawalId,
              metadata: { optionId, concurrentRace: true }
            });
            return winner;
          }
        }
        throw txErr;
      }
    }

    // Standalone Fallback Path: acquire single-document IdempotencyLock BEFORE debiting wallet
    const lockKey = normalizedIdempotencyKey ? `WITHDRAWAL:${userId}:${normalizedIdempotencyKey}` : null;
    let lockAcquired = false;

    if (lockKey && normalizedIdempotencyKey) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await IdempotencyLock.create({
            lockKey,
            userId,
            scope: 'WITHDRAWAL',
            key: normalizedIdempotencyKey,
            status: 'IN_PROGRESS'
          });
          lockAcquired = true;
          break;
        } catch (lockErr: any) {
          if (!isDuplicateKeyError(lockErr)) {
            throw lockErr;
          }
          const winner = await waitForWinningWithdrawal(userId, normalizedIdempotencyKey, lockKey);
          if (winner) {
            await AuditLog.create({
              actorId: userId,
              action: 'WITHDRAWAL_IDEMPOTENCY_REPLAY',
              targetUserId: userId,
              targetType: 'Withdrawal',
              referenceId: winner.withdrawalId,
              metadata: { optionId, concurrentRace: true }
            });
            return winner;
          }
        }
      }

      if (!lockAcquired) {
        throw new Error('Concurrent withdrawal with this idempotencyKey failed before completion; please retry');
      }
    }

    let debitResult: Awaited<ReturnType<typeof WalletService.debitWallet>> | null = null;
    let createdWithdrawal = false;

    try {
      debitResult = await WalletService.debitWallet({
        userId,
        currency: 'ves',
        amount: option.requiredAmount,
        source: 'WITHDRAWAL',
        description: `Withdrawal request for ${option.name} (${option.currency} ${option.payoutValue})`,
        referenceId: withdrawalId,
        referenceType: 'WITHDRAWAL',
        metadata: {
          optionId: option.optionId,
          method: option.type,
          payoutAmount: option.payoutValue,
          payoutCurrency: option.currency
        }
      });

      const withdrawal = await Withdrawal.create({
        withdrawalId,
        userId,
        method: option.type,
        optionId: option.optionId,
        currency: 'ves',
        payoutCurrency: option.currency,
        currencyAmount: option.requiredAmount,
        payoutAmount: option.payoutValue,
        payoutDetails: validatedDetails,
        status: 'PENDING',
        transactionId: debitResult.transaction.transactionId,
        ...(normalizedIdempotencyKey ? { idempotencyKey: normalizedIdempotencyKey } : {}),
        providerMode: defaultPaymentProvider.mode,
        requestedAt: new Date()
      });
      createdWithdrawal = true;

      await AuditLog.create({
        actorId: userId,
        action: 'WITHDRAWAL_REQUESTED',
        targetUserId: userId,
        targetType: 'Withdrawal',
        referenceId: withdrawalId,
        metadata: {
          currencyAmount: option.requiredAmount,
          payoutAmount: option.payoutValue,
          payoutCurrency: option.currency,
          method: option.type,
          providerMode: defaultPaymentProvider.mode
        }
      });

      if (lockAcquired && lockKey) {
        await IdempotencyLock.updateOne(
          { lockKey },
          { $set: { status: 'COMPLETED', withdrawalId: withdrawal.withdrawalId } }
        ).catch(() => undefined);
      }

      return withdrawal;
    } catch (standaloneErr: any) {
      if (lockAcquired && lockKey) {
        await IdempotencyLock.deleteOne({ lockKey, status: 'IN_PROGRESS' }).catch(() => undefined);
      }

      if (createdWithdrawal) {
        await Withdrawal.deleteOne({ withdrawalId }).catch(() => undefined);
      }

      if (debitResult) {
        if (debitResult.transaction.journalGroupId) {
          await JournalEntry.deleteMany({ journalGroupId: debitResult.transaction.journalGroupId }).catch(
            () => undefined
          );
        }
        await WalletTransaction.deleteOne({ transactionId: debitResult.transaction.transactionId }).catch(
          () => undefined
        );
        await Wallet.findOneAndUpdate(
          { userId },
          { $inc: { ves: option.requiredAmount } }
        ).catch(() => undefined);
      }

      if (normalizedIdempotencyKey && isDuplicateKeyError(standaloneErr)) {
        const winner = await Withdrawal.findOne({
          userId,
          idempotencyKey: normalizedIdempotencyKey
        });
        if (winner) {
          await AuditLog.create({
            actorId: userId,
            action: 'WITHDRAWAL_IDEMPOTENCY_REPLAY',
            targetUserId: userId,
            targetType: 'Withdrawal',
            referenceId: winner.withdrawalId,
            metadata: { optionId, concurrentRace: true }
          });
          return winner;
        }
      }

      throw standaloneErr;
    }
  }

  static async approveWithdrawal(
    withdrawalId: string,
    adminId: string,
    reviewNote?: string
  ): Promise<IWithdrawal> {
    const resolvedNote = reviewNote || 'Approved by administrator (Sandbox Simulated Settlement)';
    const processedAt = new Date();

    const { result } = await runInTransaction(async ({ session, transactional }) => {
      const previousDoc = await Withdrawal.findOneAndUpdate(
        {
          withdrawalId,
          status: { $in: ['PENDING', 'PROCESSING'] }
        },
        {
          $set: {
            status: 'APPROVED',
            processedAt,
            reviewNote: resolvedNote,
            providerMode: defaultPaymentProvider.mode
          }
        },
        {
          returnDocument: 'before',
          ...(session ? { session } : {})
        }
      );

      if (!previousDoc) {
        const existing = await Withdrawal.findOne({ withdrawalId }).session(session ?? null);
        if (!existing) {
          throw new Error(`Withdrawal not found: ${withdrawalId}`);
        }
        throw new Error(`Cannot approve withdrawal with status: ${existing.status}`);
      }

      const previousStatus = previousDoc.status;

      try {
        const payoutExecution = await defaultPaymentProvider.executePayout({
          withdrawalId: previousDoc.withdrawalId,
          userId: previousDoc.userId,
          method: previousDoc.method,
          payoutCurrency: previousDoc.payoutCurrency || 'USD',
          payoutAmount: previousDoc.payoutAmount,
          payoutDetails: previousDoc.payoutDetails
        });

        const updatedWithdrawal = await Withdrawal.findOneAndUpdate(
          { withdrawalId, status: 'APPROVED' },
          {
            $set: {
              providerReferenceId: payoutExecution.providerReferenceId,
              providerMode: payoutExecution.providerMode
            }
          },
          {
            returnDocument: 'after',
            ...(session ? { session } : {})
          }
        );

        if (!updatedWithdrawal) {
          throw new Error(`Failed to finalize approved withdrawal ${withdrawalId}`);
        }

        const auditPayload = {
          actorId: adminId,
          action: 'WITHDRAWAL_APPROVED',
          targetUserId: updatedWithdrawal.userId,
          targetType: 'Withdrawal',
          referenceId: withdrawalId,
          metadata: {
            reviewNote: resolvedNote,
            providerMode: payoutExecution.providerMode,
            providerReferenceId: payoutExecution.providerReferenceId,
            simulated: payoutExecution.simulated
          }
        };

        if (session) {
          await AuditLog.create([auditPayload], { session });
        } else {
          await AuditLog.create(auditPayload);
        }

        return updatedWithdrawal;
      } catch (approveErr) {
        if (!transactional) {
          await Withdrawal.findOneAndUpdate(
            { withdrawalId, status: 'APPROVED' },
            {
              $set: { status: previousStatus },
              $unset: { processedAt: '', reviewNote: '', providerReferenceId: '' }
            }
          ).catch(() => undefined);
        }
        throw approveErr;
      }
    });

    return result;
  }

  static async rejectWithdrawal(
    withdrawalId: string,
    adminId: string,
    rejectionReason: string
  ): Promise<IWithdrawal> {
    const trimmedReason = (rejectionReason || '').trim();
    if (!trimmedReason) {
      throw new Error('A rejection reason is required for audit compliance');
    }

    const processedAt = new Date();

    const { result } = await runInTransaction(async ({ session, transactional }) => {
      const previousDoc = await Withdrawal.findOneAndUpdate(
        {
          withdrawalId,
          status: { $in: ['PENDING', 'PROCESSING'] }
        },
        {
          $set: {
            status: 'REJECTED',
            processedAt,
            rejectionReason: trimmedReason
          }
        },
        {
          returnDocument: 'before',
          ...(session ? { session } : {})
        }
      );

      if (!previousDoc) {
        const existing = await Withdrawal.findOne({ withdrawalId }).session(session ?? null);
        if (!existing) {
          throw new Error(`Withdrawal not found: ${withdrawalId}`);
        }
        throw new Error(`Cannot reject withdrawal with terminal or processed status: ${existing.status}`);
      }

      const previousStatus = previousDoc.status;
      let refundOp: Awaited<ReturnType<typeof WalletService.creditWallet>> | null = null;

      try {
        const existingRefund = await WalletTransaction.findOne({
          userId: previousDoc.userId,
          referenceId: withdrawalId,
          source: 'REFUND'
        }).session(session ?? null);

        if (existingRefund) {
          throw new Error(`Refund already exists for withdrawal ${withdrawalId}`);
        }

        refundOp = await WalletService.creditWallet({
          userId: previousDoc.userId,
          currency: 'ves',
          amount: previousDoc.currencyAmount,
          source: 'REFUND',
          description: `Reversal for rejected withdrawal ${withdrawalId}: ${trimmedReason}`,
          referenceId: withdrawalId,
          referenceType: 'WITHDRAWAL',
          metadata: {
            originalTransactionId: previousDoc.transactionId,
            rejectionReason: trimmedReason
          },
          session
        });

        const auditPayload = {
          actorId: adminId,
          action: 'WITHDRAWAL_REJECTED_REFUNDED',
          targetUserId: previousDoc.userId,
          targetType: 'Withdrawal',
          referenceId: withdrawalId,
          metadata: {
            refundedAmount: previousDoc.currencyAmount,
            reason: trimmedReason
          }
        };

        if (session) {
          await AuditLog.create([auditPayload], { session });
        } else {
          await AuditLog.create(auditPayload);
        }

        const rejectedWithdrawal = await Withdrawal.findOne({ withdrawalId }).session(session ?? null);
        if (!rejectedWithdrawal) {
          throw new Error(`Withdrawal disappeared after rejection: ${withdrawalId}`);
        }
        return rejectedWithdrawal;
      } catch (rejectErr) {
        if (!transactional) {
          if (refundOp) {
            if (refundOp.transaction.journalGroupId) {
              await JournalEntry.deleteMany({
                journalGroupId: refundOp.transaction.journalGroupId
              }).catch(() => undefined);
            }
            await WalletTransaction.deleteOne({
              transactionId: refundOp.transaction.transactionId
            }).catch(() => undefined);
            await Wallet.findOneAndUpdate(
              { userId: previousDoc.userId, ves: { $gte: previousDoc.currencyAmount } },
              { $inc: { ves: -previousDoc.currencyAmount } }
            ).catch(() => undefined);
          }

          await Withdrawal.findOneAndUpdate(
            { withdrawalId, status: 'REJECTED' },
            {
              $set: { status: previousStatus },
              $unset: { processedAt: '', rejectionReason: '' }
            }
          ).catch(() => undefined);
        }
        throw rejectErr;
      }
    });

    return result;
  }
}
