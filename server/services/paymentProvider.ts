import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { GatewayWebhookEvent, PaymentGatewayKey } from '../models/GatewayWebhookEvent.js';

export type { PaymentGatewayKey };

export type GatewayErrorCode =
  | 'GATEWAY_NOT_CONFIGURED'
  | 'INVALID_BENEFICIARY'
  | 'SIGNATURE_INVALID'
  | 'TIMESTAMP_EXPIRED'
  | 'UNSUPPORTED_GATEWAY'
  | 'INVALID_WEBHOOK_PAYLOAD';

export class PaymentGatewayError extends Error {
  readonly code: GatewayErrorCode;
  readonly httpStatus: number;

  constructor(code: GatewayErrorCode, message: string, httpStatus = 400) {
    super(message);
    this.name = 'PaymentGatewayError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface PayoutExecutionInput {
  withdrawalId: string;
  userId: string;
  method: string;
  payoutCurrency: string;
  payoutAmount: number;
  payoutDetails: Record<string, any>;
  idempotencyKey?: string;
}

export interface PayoutExecutionResult {
  accepted: boolean;
  simulated: boolean;
  providerId: string;
  providerMode: 'SANDBOX_SIMULATED';
  providerReferenceId: string;
  processedAt: Date;
  statusNote: string;
}

export interface PaymentProvider {
  readonly providerId: string;
  readonly mode: 'SANDBOX_SIMULATED';
  validateBeneficiary(method: string, details: any): Record<string, any>;
  executePayout(input: PayoutExecutionInput): Promise<PayoutExecutionResult>;
}

export interface GatewayReadinessItem {
  gateway: PaymentGatewayKey;
  displayName: string;
  mode: 'SANDBOX_SIMULATED' | 'LIVE_DISABLED_MISSING_CREDENTIALS' | 'LIVE_CONFIGURED_DRY_RUN';
  configured: boolean;
  liveTransfersEnabled: boolean;
  requiredEnvVars: string[];
  missingEnvVars: string[];
  webhookPath: string;
}

export interface WebhookVerificationInput {
  gateway: PaymentGatewayKey;
  rawBody: string | Buffer;
  providedSignature?: string;
  webhookSecret?: string;
  timestampHeader?: string;
  maxTimestampSkewSeconds?: number;
}

export interface NormalizedWebhookInput {
  gateway: PaymentGatewayKey;
  webhookEventId: string;
  eventType: string;
  withdrawalId?: string;
  providerReferenceId?: string;
  rawBody: string | Buffer;
  providedSignature?: string;
  timestampHeader?: string;
  maxTimestampSkewSeconds?: number;
}

export interface WebhookProcessResult {
  accepted: boolean;
  deduplicated: boolean;
  gateway: PaymentGatewayKey;
  webhookEventId: string;
  eventType: string;
  status: 'VERIFIED' | 'DUPLICATE';
  notice: string;
}

const UPI_VPA_REGEX = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class SandboxPaymentProvider implements PaymentProvider {
  readonly providerId = 'veloop-sandbox-provider';
  readonly mode = 'SANDBOX_SIMULATED' as const;

  validateBeneficiary(method: string, details: any): Record<string, any> {
    if (!details) {
      throw new Error('Payout details are required');
    }

    let parsed: Record<string, any> = {};
    if (typeof details === 'string') {
      const trimmed = details.trim();
      if (!trimmed || trimmed.length > 200) {
        throw new Error('Payout details must be between 1 and 200 characters');
      }
      parsed = { address: trimmed, raw: trimmed, upiId: trimmed, email: trimmed, paypalEmail: trimmed };
    } else if (typeof details === 'object' && !Array.isArray(details)) {
      parsed = { ...details };
    } else {
      throw new Error('Invalid payout details format');
    }

    const t = (method || '').toLowerCase();
    if (t.includes('upi')) {
      const upiId = String(parsed.upiId || parsed.upi || parsed.raw || parsed.address || '').trim();
      if (!UPI_VPA_REGEX.test(upiId)) {
        throw new Error('Please enter a valid UPI ID (e.g. username@okhdfcbank or phone@upi)');
      }
      parsed.upiId = upiId;
    } else if (t.includes('paypal')) {
      const email = String(parsed.paypalEmail || parsed.email || parsed.raw || parsed.address || '').trim();
      if (!EMAIL_REGEX.test(email)) {
        throw new Error('Please enter a valid PayPal account email address');
      }
      parsed.paypalEmail = email.toLowerCase();
    } else if (t.includes('amazon') || t.includes('google')) {
      const email = String(parsed.email || parsed.deliveryEmail || parsed.raw || parsed.address || '').trim();
      if (!EMAIL_REGEX.test(email)) {
        throw new Error('Please enter a valid email address to receive your e-voucher code');
      }
      parsed.deliveryEmail = email.toLowerCase();
    }

    return parsed;
  }

  async executePayout(input: PayoutExecutionInput): Promise<PayoutExecutionResult> {
    if (!Number.isFinite(input.payoutAmount) || input.payoutAmount <= 0) {
      throw new Error('Payout amount must be a positive finite number');
    }

    this.validateBeneficiary(input.method, input.payoutDetails);

    const methodTag =
      input.method
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '')
        .slice(0, 6) || 'PAYOUT';

    const providerReferenceId = `SBX-${methodTag}-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;

    return {
      accepted: true,
      simulated: true,
      providerId: this.providerId,
      providerMode: this.mode,
      providerReferenceId,
      processedAt: new Date(),
      statusNote: `Simulated sandbox ${input.method} settlement (${input.payoutCurrency} ${input.payoutAmount}) — no real fiat transferred`
    };
  }
}

interface ExternalGatewayConfigSpec {
  gateway: Exclude<PaymentGatewayKey, 'SANDBOX'>;
  displayName: string;
  requiredEnvVars: string[];
  webhookSecretEnvVar: string;
  webhookPath: string;
}

const EXTERNAL_GATEWAY_SPECS: ExternalGatewayConfigSpec[] = [
  {
    gateway: 'RAZORPAYX',
    displayName: 'RazorpayX Payouts (UPI / Bank)',
    requiredEnvVars: [
      'RAZORPAYX_KEY_ID',
      'RAZORPAYX_KEY_SECRET',
      'RAZORPAYX_ACCOUNT_NUMBER',
      'RAZORPAYX_WEBHOOK_SECRET'
    ],
    webhookSecretEnvVar: 'RAZORPAYX_WEBHOOK_SECRET',
    webhookPath: '/api/integrations/webhooks/payments/razorpayx'
  },
  {
    gateway: 'CASHFREE',
    displayName: 'Cashfree Payouts (UPI / IMPS)',
    requiredEnvVars: [
      'CASHFREE_CLIENT_ID',
      'CASHFREE_CLIENT_SECRET',
      'CASHFREE_WEBHOOK_SECRET'
    ],
    webhookSecretEnvVar: 'CASHFREE_WEBHOOK_SECRET',
    webhookPath: '/api/integrations/webhooks/payments/cashfree'
  },
  {
    gateway: 'PAYPAL',
    displayName: 'PayPal Payouts API (Global USD/EUR)',
    requiredEnvVars: [
      'PAYPAL_CLIENT_ID',
      'PAYPAL_CLIENT_SECRET',
      'PAYPAL_WEBHOOK_ID',
      'PAYPAL_WEBHOOK_SECRET'
    ],
    webhookSecretEnvVar: 'PAYPAL_WEBHOOK_SECRET',
    webhookPath: '/api/integrations/webhooks/payments/paypal'
  }
];

export function normalizePaymentGatewayKey(raw: string): PaymentGatewayKey | null {
  const upper = (raw || '').trim().toUpperCase();
  if (upper === 'SANDBOX' || upper === 'RAZORPAYX' || upper === 'CASHFREE' || upper === 'PAYPAL') {
    return upper;
  }
  return null;
}

export function getPaymentGatewayReadinessSnapshot(
  env: NodeJS.ProcessEnv = process.env
): {
  activeExecutionMode: 'SANDBOX_SIMULATED';
  realTransfersEnabled: false;
  gateways: GatewayReadinessItem[];
} {
  const liveOptIn = (env.ENABLE_LIVE_PAYOUT_GATEWAYS || '').trim().toLowerCase() === 'true';

  const gateways: GatewayReadinessItem[] = [
    {
      gateway: 'SANDBOX',
      displayName: 'SandboxPaymentProvider (Built-in Simulation)',
      mode: 'SANDBOX_SIMULATED',
      configured: true,
      liveTransfersEnabled: false,
      requiredEnvVars: [],
      missingEnvVars: [],
      webhookPath: '/api/integrations/webhooks/payments/sandbox'
    },
    ...EXTERNAL_GATEWAY_SPECS.map((spec): GatewayReadinessItem => {
      const missingEnvVars = spec.requiredEnvVars.filter((k) => !(env[k] || '').trim());
      const configured = missingEnvVars.length === 0;
      return {
        gateway: spec.gateway,
        displayName: spec.displayName,
        mode: configured && liveOptIn ? 'LIVE_CONFIGURED_DRY_RUN' : 'LIVE_DISABLED_MISSING_CREDENTIALS',
        configured,
        liveTransfersEnabled: false,
        requiredEnvVars: [...spec.requiredEnvVars],
        missingEnvVars,
        webhookPath: spec.webhookPath
      };
    })
  ];

  return {
    activeExecutionMode: 'SANDBOX_SIMULATED',
    realTransfersEnabled: false,
    gateways
  };
}

/**
 * Fail-closed adapter stub for external live payment gateways.
 * Never invents API keys, bypasses credentials, or triggers real money movement.
 */
export class DisabledExternalGatewayAdapter {
  readonly spec: ExternalGatewayConfigSpec;

  constructor(gateway: Exclude<PaymentGatewayKey, 'SANDBOX'>) {
    const found = EXTERNAL_GATEWAY_SPECS.find((s) => s.gateway === gateway);
    if (!found) {
      throw new PaymentGatewayError('UNSUPPORTED_GATEWAY', `Unsupported payment gateway: ${gateway}`, 400);
    }
    this.spec = found;
  }

  assertConfigured(env: NodeJS.ProcessEnv = process.env): void {
    const missing = this.spec.requiredEnvVars.filter((k) => !(env[k] || '').trim());
    if (missing.length > 0) {
      throw new PaymentGatewayError(
        'GATEWAY_NOT_CONFIGURED',
        `${this.spec.displayName} is disabled: missing required server credentials (${missing.join(', ')}).`,
        503
      );
    }
    if ((env.ENABLE_LIVE_PAYOUT_GATEWAYS || '').trim().toLowerCase() !== 'true') {
      throw new PaymentGatewayError(
        'GATEWAY_NOT_CONFIGURED',
        `${this.spec.displayName} live execution is disabled until ENABLE_LIVE_PAYOUT_GATEWAYS=true and finance approval are granted.`,
        503
      );
    }
  }

  async executePayout(_input: PayoutExecutionInput, env: NodeJS.ProcessEnv = process.env): Promise<never> {
    this.assertConfigured(env);
    throw new PaymentGatewayError(
      'GATEWAY_NOT_CONFIGURED',
      `${this.spec.displayName} HTTP client execution requires verified merchant onboarding and webhook provisioning.`,
      503
    );
  }
}

export function getWebhookSecretForGateway(
  gateway: PaymentGatewayKey,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  if (gateway === 'SANDBOX') {
    return (env.SANDBOX_WEBHOOK_SECRET || '').trim() || undefined;
  }
  const spec = EXTERNAL_GATEWAY_SPECS.find((s) => s.gateway === gateway);
  if (!spec) return undefined;
  return (env[spec.webhookSecretEnvVar] || '').trim() || undefined;
}

export function verifyWebhookHmacSignature(input: WebhookVerificationInput): {
  valid: true;
  payloadHash: string;
} {
  const secret = (input.webhookSecret || '').trim();
  if (!secret) {
    throw new PaymentGatewayError(
      'GATEWAY_NOT_CONFIGURED',
      `Webhook verification failed closed: webhook secret for ${input.gateway} is not configured.`,
      503
    );
  }

  if (input.timestampHeader !== undefined) {
    const parsedTs = Number(input.timestampHeader);
    if (!Number.isFinite(parsedTs)) {
      throw new PaymentGatewayError('TIMESTAMP_EXPIRED', 'Invalid webhook timestamp header', 401);
    }
    const tsMs = parsedTs > 1e12 ? parsedTs : parsedTs * 1000;
    const maxSkewMs = (input.maxTimestampSkewSeconds ?? 300) * 1000;
    if (Math.abs(Date.now() - tsMs) > maxSkewMs) {
      throw new PaymentGatewayError(
        'TIMESTAMP_EXPIRED',
        'Webhook timestamp is outside the permitted replay tolerance window',
        401
      );
    }
  }

  const providedRaw = (input.providedSignature || '').trim().replace(/^sha256=/i, '');
  if (!/^[a-fA-F0-9]{64}$/.test(providedRaw)) {
    throw new PaymentGatewayError('SIGNATURE_INVALID', 'Missing or malformed SHA-256 webhook signature', 401);
  }

  const payloadBuf = Buffer.isBuffer(input.rawBody) ? input.rawBody : Buffer.from(input.rawBody, 'utf8');
  const expectedHex = createHmac('sha256', secret).update(payloadBuf).digest('hex');

  const providedBuf = Buffer.from(providedHexNormalized(providedRaw), 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    throw new PaymentGatewayError('SIGNATURE_INVALID', 'Invalid webhook HMAC signature', 401);
  }

  const payloadHash = createHash('sha256').update(payloadBuf).digest('hex');
  return { valid: true, payloadHash };
}

function providedHexNormalized(hex: string): string {
  return hex.toLowerCase();
}

export async function processVerifiedWebhookEvent(
  input: NormalizedWebhookInput,
  env: NodeJS.ProcessEnv = process.env
): Promise<WebhookProcessResult> {
  const secret = getWebhookSecretForGateway(input.gateway, env);
  const { payloadHash } = verifyWebhookHmacSignature({
    gateway: input.gateway,
    rawBody: input.rawBody,
    providedSignature: input.providedSignature,
    webhookSecret: secret,
    timestampHeader: input.timestampHeader,
    maxTimestampSkewSeconds: input.maxTimestampSkewSeconds
  });

  const cleanEventId = (input.webhookEventId || '').trim();
  const cleanEventType = (input.eventType || '').trim();
  if (!cleanEventId || cleanEventId.length > 160 || !cleanEventType || cleanEventType.length > 120) {
    throw new PaymentGatewayError(
      'INVALID_WEBHOOK_PAYLOAD',
      'webhookEventId and eventType strings are required',
      400
    );
  }

  try {
    await GatewayWebhookEvent.create({
      gateway: input.gateway,
      webhookEventId: cleanEventId,
      eventType: cleanEventType,
      ...(input.withdrawalId ? { withdrawalId: input.withdrawalId.trim() } : {}),
      ...(input.providerReferenceId ? { providerReferenceId: input.providerReferenceId.trim() } : {}),
      status: 'VERIFIED',
      signatureVerified: true,
      payloadHash,
      receivedAt: new Date()
    });

    return {
      accepted: true,
      deduplicated: false,
      gateway: input.gateway,
      webhookEventId: cleanEventId,
      eventType: cleanEventType,
      status: 'VERIFIED',
      notice:
        'Webhook signature verified and event persisted idempotently. Automated live settlement state mutation remains disabled until live gateway rollout approval.'
    };
  } catch (err: any) {
    if (err?.code === 11000 || String(err?.message || '').includes('E11000')) {
      return {
        accepted: true,
        deduplicated: true,
        gateway: input.gateway,
        webhookEventId: cleanEventId,
        eventType: cleanEventType,
        status: 'DUPLICATE',
        notice: 'Duplicate webhookEventId ignored idempotently.'
      };
    }
    throw err;
  }
}

export const defaultPaymentProvider: PaymentProvider = new SandboxPaymentProvider();
