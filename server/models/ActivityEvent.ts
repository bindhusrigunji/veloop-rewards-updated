import mongoose, { Schema, Document } from 'mongoose';

export type ActivityEventDomain =
  | 'AD_REVENUE'
  | 'SESSION_LOG'
  | 'TASK_EVENT'
  | 'FEATURE_EVENT';

export type ActivityDataOrigin =
  | 'SIMULATED_TEST_FIXTURE'
  | 'VELOOP_STAGE'
  | 'VELOOP_PRODUCTION';

export interface IActivityEvent extends Document {
  eventDomain: ActivityEventDomain;
  eventId: string;
  sourceSystem: string;
  userId?: string;
  sessionId?: string;
  dataOrigin: ActivityDataOrigin;
  occurredAt: Date;
  ingestedAt: Date;
  payload: Record<string, any>;
}

const ActivityEventSchema: Schema = new Schema(
  {
    eventDomain: {
      type: String,
      required: true,
      enum: ['AD_REVENUE', 'SESSION_LOG', 'TASK_EVENT', 'FEATURE_EVENT'],
      index: true
    },
    eventId: { type: String, required: true },
    sourceSystem: { type: String, required: true, default: 'veloop-app' },
    userId: { type: String, index: true },
    sessionId: { type: String, index: true },
    dataOrigin: {
      type: String,
      required: true,
      enum: ['SIMULATED_TEST_FIXTURE', 'VELOOP_STAGE', 'VELOOP_PRODUCTION'],
      default: 'SIMULATED_TEST_FIXTURE',
      index: true
    },
    occurredAt: { type: Date, required: true, index: true },
    ingestedAt: { type: Date, required: true, default: Date.now },
    payload: { type: Schema.Types.Mixed, required: true, default: {} }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

ActivityEventSchema.index({ sourceSystem: 1, eventDomain: 1, eventId: 1 }, { unique: true });
ActivityEventSchema.index({ eventDomain: 1, dataOrigin: 1, occurredAt: -1 });

export const ActivityEvent = mongoose.model<IActivityEvent>(
  'ActivityEvent',
  ActivityEventSchema
);
