import mongoose from 'mongoose';
import { maskPhone } from '../phone.js';

export const PAYMENTS = ['COD', 'PREPAID'];
export const STATUSES = ['pending', 'delivered', 'refused'];
export const LEVELS = ['low', 'medium', 'high'];

const orderSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  orderId: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  address: { type: String, required: true, trim: true },
  pincode: { type: String, required: true, trim: true },
  amount: {
    type: Number,
    required: true,
    min: [1, 'Amount must be at least 1'],
    validate: {
      validator: Number.isFinite,
      message: 'Amount must be a finite number',
    },
  },
  payment: { type: String, enum: PAYMENTS, required: true },
  status: { type: String, enum: STATUSES, default: 'pending', required: true },
  score: { type: Number, required: true, min: 0, max: 100 },
  level: { type: String, enum: LEVELS, required: true },
  reasons: { type: [String], default: [] },
}, { timestamps: true });

// Order IDs are unique per store, not globally.
orderSchema.index({ storeId: 1, orderId: 1 }, { unique: true });
// Fast customer history lookup scoped to one store.
orderSchema.index({ storeId: 1, phone: 1, status: 1 });

export const Order = mongoose.model('Order', orderSchema);

// Never return the raw phone number or internal fields to clients.
export function serializeOrder(doc) {
  const o = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const { phone, storeId, __v, ...rest } = o;
  return { ...rest, phoneMasked: maskPhone(phone) };
}
