import mongoose from 'mongoose';

const storeSchema = new mongoose.Schema({
  storeName: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  email: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    unique: true,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Valid email is required'],
  },
  passwordHash: { type: String, required: true, select: false },
  webhookSecret: { type: String, default: null, select: false },
}, { timestamps: true });

export const Store = mongoose.model('Store', storeSchema);

export function serializeStore(doc) {
  return {
    id: String(doc._id),
    storeName: doc.storeName,
    email: doc.email,
  };
}
