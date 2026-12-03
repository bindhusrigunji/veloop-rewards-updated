import { Router, Request, Response } from 'express';
import { rateLimiter } from '../middleware/rateLimiter.js';
import {
  normalizePaymentGatewayKey,
  PaymentGatewayError,
  processVerifiedWebhookEvent
} from '../services/paymentProvider.js';
import {
  ActivityIngestionError,
  ingestActivityEvent,
  verifyActivitySourceSignature
} from '../services/activityIngestionService.js';
import { hasUnsafeMongoKeys, isPlainObject } from '../utils/validation.js';

const router = Router();

router.post(
  '/webhooks/payments/:gateway',
  rateLimiter({ windowMs: 60000, maxRequests: 120, namespace: 'payment-webhooks' }),
  async (req: Request, res: Response): Promise<void> => {
    const gateway = normalizePaymentGatewayKey(req.params.gateway);
    if (!gateway) {
      res.status(400).json({ success: false, message: 'Unsupported payment gateway identifier' });
      return;
    }

    const body = isPlainObject(req.body) ? req.body : {};
    if (hasUnsafeMongoKeys(body)) {
      res.status(400).json({ success: false, message: 'Invalid webhook payload' });
      return;
    }

    const rawBody = (req as any).rawBody || JSON.stringify(body);
    const providedSignature =
      (req.headers['x-veloop-webhook-signature'] as string | undefined) ||
      (req.headers['x-razorpay-signature'] as string | undefined) ||
      (req.headers['x-webhook-signature'] as string | undefined);
    const timestampHeader = req.headers['x-webhook-timestamp'] as string | undefined;

    try {
      const outcome = await processVerifiedWebhookEvent({
        gateway,
        webhookEventId: String(body.webhookEventId || body.id || ''),
        eventType: String(body.eventType || body.event || ''),
        withdrawalId: typeof body.withdrawalId === 'string' ? body.withdrawalId : undefined,
        providerReferenceId:
          typeof body.providerReferenceId === 'string' ? body.providerReferenceId : undefined,
        rawBody,
        providedSignature,
        timestampHeader
      });

      res.status(outcome.deduplicated ? 200 : 202).json({
        success: true,
        ...outcome
      });
    } catch (err: any) {
      if (err instanceof PaymentGatewayError) {
        res.status(err.httpStatus).json({ success: false, code: err.code, message: err.message });
        return;
      }
      res.status(500).json({ success: false, message: 'Failed to process payment webhook' });
    }
  }
);

router.post(
  '/activity/events',
  rateLimiter({ windowMs: 60000, maxRequests: 180, namespace: 'activity-ingestion' }),
  async (req: Request, res: Response): Promise<void> => {
    const rawBody = (req as any).rawBody || JSON.stringify(req.body ?? {});
    const providedSignature = req.headers['x-veloop-signature'] as string | undefined;
    const timestampHeader = req.headers['x-veloop-timestamp'] as string | undefined;

    try {
      verifyActivitySourceSignature({
        rawBody,
        providedSignature,
        timestampHeader
      });

      const result = await ingestActivityEvent(req.body);
      res.status(result.deduplicated ? 200 : 201).json({
        success: true,
        accepted: result.accepted,
        deduplicated: result.deduplicated,
        eventDomain: result.eventDomain,
        eventId: result.eventId,
        dataOrigin: result.dataOrigin
      });
    } catch (err: any) {
      if (err instanceof ActivityIngestionError) {
        res.status(err.httpStatus).json({ success: false, code: err.code, message: err.message });
        return;
      }
      res.status(500).json({ success: false, message: 'Failed to ingest activity event' });
    }
  }
);

export default router;
