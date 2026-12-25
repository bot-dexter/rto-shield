import mongoose from 'mongoose';

export const JOB_STATUSES = ['queued', 'processing', 'sent', 'dead'];

const jobSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  // Unique reference ensures at most one COD confirmation job is ever queued per order.
  orderRef: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
  orderId: { type: String, required: true, trim: true },
  type: { type: String, enum: ['cod_confirmation'], default: 'cod_confirmation', required: true },
  status: { type: String, enum: JOB_STATUSES, default: 'queued', required: true },
  attempts: { type: Number, default: 0, required: true },
  maxAttempts: { type: Number, default: 3, required: true },
  nextRunAt: { type: Date, default: Date.now, required: true },
  lockedAt: { type: Date, default: null },
  lastError: { type: String, default: '' },
  providerMessageId: { type: String, default: '' },
  sentAt: { type: Date, default: null },
}, { timestamps: true });

jobSchema.index({ status: 1, nextRunAt: 1 });
jobSchema.index({ status: 1, lockedAt: 1 });

export const Job = mongoose.model('Job', jobSchema);

export function serializeJob(doc) {
  const j = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const { storeId, orderRef, __v, ...rest } = j;
  return rest;
}
