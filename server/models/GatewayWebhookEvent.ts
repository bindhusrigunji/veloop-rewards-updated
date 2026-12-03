import mongoose, { Schema, Document } from 'mongoose';

export type PaymentGatewayKey = 'SANDBOX' | 'RAZORPAYX' | 'CASHFREE' | 'PAYPAL';
export type WebhookProcessingStatus = 'VERIFIED' | 'DUPLICATE' | 'REJECTED';

export interface IGatewayWebhookEvent extends Document {
  gateway: PaymentGatewayKey;
  webhookEventId: string;
  eventType: string;
  withdrawalId?: string;
  providerReferenceId?: string;
  status: WebhookProcessingStatus;
  signatureVerified: boolean;
  payloadHash: string;
  receivedAt: Date;
}

const GatewayWebhookEventSchema: Schema = new Schema(
  {
    gateway: {
      type: String,
      required: true,
      enum: ['SANDBOX', 'RAZORPAYX', 'CASHFREE', 'PAYPAL'],
      index: true
    },
    webhookEventId: { type: String, required: true },
    eventType: { type: String, required: true },
    withdrawalId: { type: String, index: true },
    providerReferenceId: { type: String },
    status: {
      type: String,
      required: true,
      enum: ['VERIFIED', 'DUPLICATE', 'REJECTED'],
      default: 'VERIFIED'
    },
    signatureVerified: { type: Boolean, required: true, default: false },
    payloadHash: { type: String, required: true },
    receivedAt: { type: Date, required: true, default: Date.now }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

GatewayWebhookEventSchema.index({ gateway: 1, webhookEventId: 1 }, { unique: true });

export const GatewayWebhookEvent = mongoose.model<IGatewayWebhookEvent>(
  'GatewayWebhookEvent',
  GatewayWebhookEventSchema
);
