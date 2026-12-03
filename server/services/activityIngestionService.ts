import { createHmac, timingSafeEqual } from 'crypto';
import {
  ActivityDataOrigin,
  ActivityEvent,
  ActivityEventDomain,
  IActivityEvent
} from '../models/ActivityEvent.js';
import { hasUnsafeMongoKeys, isPlainObject } from '../utils/validation.js';

export interface ActivityIngestionInput {
  eventDomain: ActivityEventDomain;
  eventId: string;
  sourceSystem: string;
  userId?: string;
  sessionId?: string;
  dataOrigin?: ActivityDataOrigin;
  occurredAt: string | Date;
  payload: Record<string, any>;
}

export interface ActivityIngestionResult {
  accepted: boolean;
  deduplicated: boolean;
  eventDomain: ActivityEventDomain;
  eventId: string;
  dataOrigin: ActivityDataOrigin;
  event?: IActivityEvent;
}

export class ActivityIngestionError extends Error {
  readonly httpStatus: number;
  readonly code:
    | 'INGESTION_NOT_CONFIGURED'
    | 'PRODUCTION_TELEMETRY_DISABLED'
    | 'UNAUTHORIZED_SOURCE'
    | 'INVALID_EVENT_PAYLOAD'
    | 'INVALID_TIMESTAMP';

  constructor(
    code:
      | 'INGESTION_NOT_CONFIGURED'
      | 'PRODUCTION_TELEMETRY_DISABLED'
      | 'UNAUTHORIZED_SOURCE'
      | 'INVALID_EVENT_PAYLOAD'
      | 'INVALID_TIMESTAMP',
    message: string,
    httpStatus = 400
  ) {
    super(message);
    this.name = 'ActivityIngestionError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const VALID_DOMAINS = new Set<ActivityEventDomain>([
  'AD_REVENUE',
  'SESSION_LOG',
  'TASK_EVENT',
  'FEATURE_EVENT'
]);

const VALID_ORIGINS = new Set<ActivityDataOrigin>([
  'SIMULATED_TEST_FIXTURE',
  'VELOOP_STAGE',
  'VELOOP_PRODUCTION'
]);

export function verifyActivitySourceSignature(params: {
  rawBody: string | Buffer;
  providedSignature?: string;
  timestampHeader?: string;
  env?: NodeJS.ProcessEnv;
}): void {
  const env = params.env ?? process.env;
  const secret = (env.VELOOP_INGESTION_SECRET || '').trim();

  if (!secret) {
    throw new ActivityIngestionError(
      'INGESTION_NOT_CONFIGURED',
      'VELOOP activity telemetry ingestion is disabled: VELOOP_INGESTION_SECRET is not configured.',
      503
    );
  }

  if (params.timestampHeader !== undefined) {
    const ts = Number(params.timestampHeader);
    if (!Number.isFinite(ts)) {
      throw new ActivityIngestionError('UNAUTHORIZED_SOURCE', 'Invalid telemetry timestamp header', 401);
    }
    const tsMs = ts > 1e12 ? ts : ts * 1000;
    if (Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      throw new ActivityIngestionError(
        'UNAUTHORIZED_SOURCE',
        'Telemetry request timestamp is outside the 5-minute replay window',
        401
      );
    }
  }

  const providedHex = (params.providedSignature || '').trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    throw new ActivityIngestionError(
      'UNAUTHORIZED_SOURCE',
      'Missing or malformed SHA-256 X-Veloop-Signature header',
      401
    );
  }

  const buf = Buffer.isBuffer(params.rawBody) ? params.rawBody : Buffer.from(params.rawBody, 'utf8');
  const expectedHex = createHmac('sha256', secret).update(buf).digest('hex');

  const a = Buffer.from(providedHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new ActivityIngestionError('UNAUTHORIZED_SOURCE', 'Invalid telemetry source HMAC signature', 401);
  }
}

export function validateAndNormalizeActivityEvent(
  input: unknown,
  env: NodeJS.ProcessEnv = process.env
): {
  eventDomain: ActivityEventDomain;
  eventId: string;
  sourceSystem: string;
  userId?: string;
  sessionId?: string;
  dataOrigin: ActivityDataOrigin;
  occurredAt: Date;
  payload: Record<string, any>;
} {
  if (!isPlainObject(input) || hasUnsafeMongoKeys(input)) {
    throw new ActivityIngestionError('INVALID_EVENT_PAYLOAD', 'Request body must be a valid flat/nested JSON object', 400);
  }

  const eventDomain = String(input.eventDomain || '').trim().toUpperCase() as ActivityEventDomain;
  if (!VALID_DOMAINS.has(eventDomain)) {
    throw new ActivityIngestionError(
      'INVALID_EVENT_PAYLOAD',
      'eventDomain must be one of AD_REVENUE, SESSION_LOG, TASK_EVENT, FEATURE_EVENT',
      400
    );
  }

  const eventId = typeof input.eventId === 'string' ? input.eventId.trim() : '';
  if (!eventId || eventId.length > 160) {
    throw new ActivityIngestionError('INVALID_EVENT_PAYLOAD', 'eventId string (1-160 chars) is required', 400);
  }

  const sourceSystem =
    typeof input.sourceSystem === 'string' && input.sourceSystem.trim()
      ? input.sourceSystem.trim().slice(0, 80)
      : 'veloop-app';

  const rawOrigin = String(input.dataOrigin || 'SIMULATED_TEST_FIXTURE').trim().toUpperCase() as ActivityDataOrigin;
  if (!VALID_ORIGINS.has(rawOrigin)) {
    throw new ActivityIngestionError(
      'INVALID_EVENT_PAYLOAD',
      'dataOrigin must be SIMULATED_TEST_FIXTURE, VELOOP_STAGE, or VELOOP_PRODUCTION',
      400
    );
  }

  const productionTelemetryEnabled =
    (env.VELOOP_PRODUCTION_TELEMETRY_ENABLED || '').trim().toLowerCase() === 'true';
  if (rawOrigin === 'VELOOP_PRODUCTION' && !productionTelemetryEnabled) {
    throw new ActivityIngestionError(
      'PRODUCTION_TELEMETRY_DISABLED',
      'VELOOP_PRODUCTION telemetry ingestion is disabled until VELOOP_PRODUCTION_TELEMETRY_ENABLED=true and company approval are granted.',
      503
    );
  }

  const parsedOccurredAt = new Date(input.occurredAt);
  if (isNaN(parsedOccurredAt.getTime())) {
    throw new ActivityIngestionError('INVALID_TIMESTAMP', 'occurredAt must be a valid ISO-8601 timestamp', 400);
  }

  const nowMs = Date.now();
  if (parsedOccurredAt.getTime() > nowMs + 5 * 60 * 1000) {
    throw new ActivityIngestionError(
      'INVALID_TIMESTAMP',
      'occurredAt cannot be more than 5 minutes in the future',
      400
    );
  }
  if (parsedOccurredAt.getTime() < nowMs - 365 * 24 * 60 * 60 * 1000) {
    throw new ActivityIngestionError(
      'INVALID_TIMESTAMP',
      'occurredAt cannot be older than 365 days',
      400
    );
  }

  const payload = isPlainObject(input.payload) ? input.payload : null;
  if (!payload) {
    throw new ActivityIngestionError('INVALID_EVENT_PAYLOAD', 'payload object is required', 400);
  }

  // Domain-specific schema validation
  if (eventDomain === 'AD_REVENUE') {
    const rev = Number(payload.estimatedRevenueUsd);
    if (
      typeof payload.adNetwork !== 'string' ||
      !payload.adNetwork.trim() ||
      typeof payload.adUnitId !== 'string' ||
      !payload.adUnitId.trim() ||
      !Number.isFinite(rev) ||
      rev < 0
    ) {
      throw new ActivityIngestionError(
        'INVALID_EVENT_PAYLOAD',
        'AD_REVENUE payload requires adNetwork, adUnitId, and finite non-negative estimatedRevenueUsd',
        400
      );
    }
  } else if (eventDomain === 'SESSION_LOG') {
    const allowedSessionTypes = new Set(['SESSION_START', 'SESSION_HEARTBEAT', 'SESSION_END']);
    if (
      typeof input.sessionId !== 'string' ||
      !input.sessionId.trim() ||
      !allowedSessionTypes.has(String(payload.eventType || '').toUpperCase())
    ) {
      throw new ActivityIngestionError(
        'INVALID_EVENT_PAYLOAD',
        'SESSION_LOG requires sessionId and payload.eventType in [SESSION_START, SESSION_HEARTBEAT, SESSION_END]',
        400
      );
    }
    if (payload.durationSec !== undefined && (!Number.isFinite(Number(payload.durationSec)) || Number(payload.durationSec) < 0)) {
      throw new ActivityIngestionError(
        'INVALID_EVENT_PAYLOAD',
        'SESSION_LOG payload.durationSec must be a finite non-negative number',
        400
      );
    }
  } else if (eventDomain === 'TASK_EVENT') {
    const allowedTaskStatuses = new Set(['STARTED', 'COMPLETED', 'ABANDONED', 'FAILED']);
    if (
      typeof payload.taskId !== 'string' ||
      !payload.taskId.trim() ||
      typeof payload.taskType !== 'string' ||
      !payload.taskType.trim() ||
      !allowedTaskStatuses.has(String(payload.status || '').toUpperCase())
    ) {
      throw new ActivityIngestionError(
        'INVALID_EVENT_PAYLOAD',
        'TASK_EVENT requires taskId, taskType, and status in [STARTED, COMPLETED, ABANDONED, FAILED]',
        400
      );
    }
  } else if (eventDomain === 'FEATURE_EVENT') {
    const allowedFeatureActions = new Set(['VIEWED', 'USED', 'COMPLETED']);
    if (
      typeof payload.featureName !== 'string' ||
      !payload.featureName.trim() ||
      !allowedFeatureActions.has(String(payload.eventAction || '').toUpperCase())
    ) {
      throw new ActivityIngestionError(
        'INVALID_EVENT_PAYLOAD',
        'FEATURE_EVENT requires featureName and eventAction in [VIEWED, USED, COMPLETED]',
        400
      );
    }
  }

  return {
    eventDomain,
    eventId,
    sourceSystem,
    ...(typeof input.userId === 'string' && input.userId.trim() ? { userId: input.userId.trim() } : {}),
    ...(typeof input.sessionId === 'string' && input.sessionId.trim() ? { sessionId: input.sessionId.trim() } : {}),
    dataOrigin: rawOrigin,
    occurredAt: parsedOccurredAt,
    payload
  };
}

export async function ingestActivityEvent(
  input: unknown,
  env: NodeJS.ProcessEnv = process.env
): Promise<ActivityIngestionResult> {
  const normalized = validateAndNormalizeActivityEvent(input, env);

  try {
    const event = await ActivityEvent.create({
      ...normalized,
      ingestedAt: new Date()
    });
    return {
      accepted: true,
      deduplicated: false,
      eventDomain: normalized.eventDomain,
      eventId: normalized.eventId,
      dataOrigin: normalized.dataOrigin,
      event
    };
  } catch (err: any) {
    if (err?.code === 11000 || String(err?.message || '').includes('E11000')) {
      return {
        accepted: true,
        deduplicated: true,
        eventDomain: normalized.eventDomain,
        eventId: normalized.eventId,
        dataOrigin: normalized.dataOrigin
      };
    }
    throw err;
  }
}

export function getActivityIngestionReadinessSnapshot(env: NodeJS.ProcessEnv = process.env) {
  const secretConfigured = Boolean((env.VELOOP_INGESTION_SECRET || '').trim());
  const telemetryEnabled = (env.VELOOP_PRODUCTION_TELEMETRY_ENABLED || '').trim().toLowerCase() === 'true';

  return {
    productionFeedConnected: false,
    s2sSecretConfigured: secretConfigured,
    telemetryIngestionEnabled: secretConfigured && telemetryEnabled,
    productionOriginEnabled: telemetryEnabled,
    productionOriginGateActive: true,
    supportedDomains: ['AD_REVENUE', 'SESSION_LOG', 'TASK_EVENT', 'FEATURE_EVENT'],
    requiredEnvVars: ['VELOOP_INGESTION_SECRET', 'VELOOP_PRODUCTION_TELEMETRY_ENABLED'],
    missingEnvVars: [
      ...(!secretConfigured ? ['VELOOP_INGESTION_SECRET'] : []),
      ...(!telemetryEnabled ? ['VELOOP_PRODUCTION_TELEMETRY_ENABLED'] : [])
    ],
    ingestionEndpoint: '/api/integrations/activity/events',
    dataOriginIsolationRule:
      'VELOOP_PRODUCTION events require VELOOP_PRODUCTION_TELEMETRY_ENABLED=true; SIMULATED_TEST_FIXTURE and VELOOP_STAGE remain isolated and never trigger automatic Wallet VEs rewards or mix with production VELOOP KPIs.'
  };
}
