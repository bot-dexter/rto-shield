// Phone helpers: normalize for matching, mask for logs and screens.

export function normalizePhone(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const digits = String(raw).replace(/\D/g, '');
  // Normalize common Indian prefixes (+91XXXXXXXXXX or 0XXXXXXXXXX) to 10 digits.
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export function isValidPhone(normalized) {
  return /^\d{10,15}$/.test(normalized);
}

export function maskPhone(raw) {
  const normalized = normalizePhone(raw);
  if (normalized.length < 4) return '****';
  return 'X'.repeat(normalized.length - 4) + normalized.slice(-4);
}
