import mongoose from 'mongoose';

const webhookEventSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  eventId: { type: String, required: true, trim: true, maxlength: 128 },
  orderId: { type: String, required: true, trim: true },
  status: { type: String, enum: ['processing', 'processed'], default: 'processing', required: true },
}, { timestamps: true });

// Guarantees idempotency per store even under concurrent webhook retries.
webhookEventSchema.index({ storeId: 1, eventId: 1 }, { unique: true });

export const WebhookEvent = mongoose.model('WebhookEvent', webhookEventSchema);
