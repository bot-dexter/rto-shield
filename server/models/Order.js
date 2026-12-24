import mongoose from 'mongoose';
import { maskPhone } from '../phone.js';

export const PAYMENTS = ['COD', 'PREPAID'];
export const STATUSES = ['pending', 'delivered', 'refused'];
export const LEVELS = ['low', 'medium', 'high'];

const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, trim: true, unique: true },
  phone: { type: String, required: true, trim: true, index: true },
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

export const Order = mongoose.model('Order', orderSchema);

// Never return the raw phone number to clients or UI screens.
export function serializeOrder(doc) {
  const o = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const { phone, __v, ...rest } = o;
  return { ...rest, phoneMasked: maskPhone(phone) };
}
