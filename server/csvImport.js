import { parseCsv, parseOrderDate } from './csv.js';
import { Order } from './models/Order.js';
import { isValidPhone, normalizePhone } from './phone.js';
import { scoreOrder } from './score.js';

export const REQUIRED_CSV_FIELDS = ['orderId', 'phone', 'address', 'pincode', 'amount', 'payment'];
export const OPTIONAL_CSV_FIELDS = ['status', 'product', 'orderedAt'];
export const MAX_CSV_ROWS = 5000;

function normalizePayment(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'cod' || s === 'cash on delivery' || s === 'cash_on_delivery') return 'COD';
  if (['prepaid', 'paid', 'online', 'upi', 'card'].includes(s)) return 'PREPAID';
  return null;
}

function normalizeStatus(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s || ['pending', 'open', 'in_transit', 'in transit', 'new'].includes(s)) return 'pending';
  if (['delivered', 'completed', 'complete'].includes(s)) return 'delivered';
  if (['refused', 'rto', 'returned', 'return', 'undelivered'].includes(s)) return 'refused';
  return null;
}

function parseAmount(raw) {
  const cleaned = String(raw ?? '').trim().replace(/[₹,\s]/g, '');
  if (!cleaned) return NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

export async function importOrdersFromCsv({ storeId, csvText, mapping }) {
  if (!csvText || typeof csvText !== 'string') {
    throw Object.assign(new Error('CSV text is required'), { statusCode: 400 });
  }
  if (!mapping || typeof mapping !== 'object') {
    throw Object.assign(new Error('Column mapping is required'), { statusCode: 400 });
  }

  const { headers, rows } = parseCsv(csvText);
  if (!headers.length) {
    throw Object.assign(new Error('CSV file is empty'), { statusCode: 400 });
  }
  if (rows.length > MAX_CSV_ROWS) {
    throw Object.assign(new Error(`CSV exceeds maximum of ${MAX_CSV_ROWS} rows per import`), { statusCode: 400 });
  }

  const headerIndex = new Map();
  headers.forEach((h, i) => {
    if (!headerIndex.has(h)) headerIndex.set(h, i);
  });

  // Validate required and optional mapped columns exist in the CSV header.
  const fieldIndexes = {};
  for (const field of REQUIRED_CSV_FIELDS) {
    const col = typeof mapping[field] === 'string' ? mapping[field].trim() : '';
    if (!col) {
      throw Object.assign(new Error(`Missing column mapping for required field "${field}"`), { statusCode: 400 });
    }
    if (!headerIndex.has(col)) {
      throw Object.assign(new Error(`Mapped column "${col}" for "${field}" not found in CSV headers`), { statusCode: 400 });
    }
    fieldIndexes[field] = headerIndex.get(col);
  }
  for (const field of OPTIONAL_CSV_FIELDS) {
    const col = typeof mapping[field] === 'string' ? mapping[field].trim() : '';
    if (!col) continue;
    if (!headerIndex.has(col)) {
      throw Object.assign(new Error(`Mapped column "${col}" for "${field}" not found in CSV headers`), { statusCode: 400 });
    }
    fieldIndexes[field] = headerIndex.get(col);
  }

  const warnings = [];
  const hasDateColumn = fieldIndexes.orderedAt !== undefined;
  if (!hasDateColumn) {
    warnings.push('No order date column mapped; scoring used CSV row order as a fallback.');
  } else {
    warnings.push(
      'Point-in-time scoring counts completed orders with an earlier order date (no separate delivery/RTO timestamp is imported).',
    );
  }

  const rejectedRows = [];
  const seenInCsv = new Set();
  const candidates = [];
  let duplicates = 0;
  const fallbackBaseMs = Date.now() - rows.length * 1000;

  const getCell = (cells, field) => {
    const idx = fieldIndexes[field];
    return idx === undefined ? '' : (cells[idx] ?? '').trim();
  };

  rows.forEach(({ rowNumber, cells }, arrayIdx) => {
    const orderId = getCell(cells, 'orderId');
    const rawPhone = getCell(cells, 'phone');
    const address = getCell(cells, 'address');
    const pincode = getCell(cells, 'pincode');
    const rawAmount = getCell(cells, 'amount');
    const rawPayment = getCell(cells, 'payment');
    const rawStatus = getCell(cells, 'status');
    const product = getCell(cells, 'product').slice(0, 120);
    const rawDate = getCell(cells, 'orderedAt');

    const reject = reason => {
      rejectedRows.push({ row: rowNumber, orderId: orderId || '(missing)', reason });
    };

    if (!orderId) return reject('Missing order ID');
    if (seenInCsv.has(orderId)) {
      duplicates++;
      return reject('Duplicate order ID in CSV');
    }

    const phone = normalizePhone(rawPhone);
    if (!isValidPhone(phone)) return reject('Invalid phone (must contain 10 to 15 digits)');
    if (!address) return reject('Missing address');
    if (!pincode) return reject('Missing pincode');

    const amount = parseAmount(rawAmount);
    if (!Number.isFinite(amount) || amount < 1) return reject('Invalid amount (must be >= 1)');

    const payment = normalizePayment(rawPayment);
    if (!payment) return reject('Invalid payment (expected COD or PREPAID)');

    const status = fieldIndexes.status !== undefined ? normalizeStatus(rawStatus) : 'pending';
    if (!status) return reject('Invalid status (expected pending, delivered, or refused/RTO)');

    let orderedAt;
    if (hasDateColumn) {
      orderedAt = parseOrderDate(rawDate);
      if (!orderedAt) return reject('Invalid order date (use YYYY-MM-DD or DD/MM/YYYY)');
    } else {
      orderedAt = new Date(fallbackBaseMs + arrayIdx * 1000);
    }

    seenInCsv.add(orderId);
    candidates.push({ rowNumber, orderId, phone, address, pincode, product, amount, payment, status, orderedAt });
  });

  if (!candidates.length) {
    return {
      totalRows: rows.length,
      imported: 0,
      duplicates,
      rejected: rejectedRows.length,
      warnings,
      rejectedRows,
    };
  }

  // Filter out orders that already exist in this store.
  const existingOrders = await Order.find(
    { storeId, orderId: { $in: candidates.map(c => c.orderId) } },
    { orderId: 1 },
  ).lean();
  const existingIds = new Set(existingOrders.map(o => o.orderId));

  const toImport = [];
  for (const c of candidates) {
    if (existingIds.has(c.orderId)) {
      duplicates++;
      rejectedRows.push({
        row: c.rowNumber,
        orderId: c.orderId,
        reason: 'Order ID already exists in store',
      });
    } else {
      toImport.push(c);
    }
  }

  if (!toImport.length) {
    rejectedRows.sort((a, b) => a.row - b.row);
    return {
      totalRows: rows.length,
      imported: 0,
      duplicates,
      rejected: rejectedRows.length,
      warnings,
      rejectedRows,
    };
  }

  // Load existing completed history for this store and only the phones present in the batch.
  const uniquePhones = [...new Set(toImport.map(c => c.phone))];
  const pastDocs = await Order.find(
    { storeId, phone: { $in: uniquePhones }, status: { $in: ['refused', 'delivered'] } },
    { phone: 1, status: 1, orderedAt: 1 },
  ).lean();

  const historyByPhone = new Map();
  for (const doc of pastDocs) {
    if (!historyByPhone.has(doc.phone)) historyByPhone.set(doc.phone, []);
    historyByPhone.get(doc.phone).push({
      time: new Date(doc.orderedAt).getTime(),
      status: doc.status,
    });
  }

  // Sort chronologically ascending so each order only sees history strictly before its orderedAt.
  toImport.sort((a, b) => a.orderedAt.getTime() - b.orderedAt.getTime() || a.rowNumber - b.rowNumber);

  const docsToInsert = toImport.map(c => {
    const t = c.orderedAt.getTime();
    const events = historyByPhone.get(c.phone) || [];
    let refused = 0;
    let delivered = 0;
    for (const ev of events) {
      if (ev.time < t) {
        if (ev.status === 'refused') refused++;
        else if (ev.status === 'delivered') delivered++;
      }
    }

    const risk = scoreOrder(c, { refused, delivered });

    // Record this order's outcome only AFTER scoring it, for subsequent orders with a later orderedAt.
    if (c.status === 'refused' || c.status === 'delivered') {
      if (!historyByPhone.has(c.phone)) historyByPhone.set(c.phone, []);
      historyByPhone.get(c.phone).push({ time: t, status: c.status });
    }

    return {
      storeId,
      orderId: c.orderId,
      phone: c.phone,
      address: c.address,
      pincode: c.pincode,
      product: c.product,
      amount: c.amount,
      payment: c.payment,
      status: c.status,
      source: 'csv',
      orderedAt: c.orderedAt,
      ...risk,
    };
  });

  let imported = docsToInsert.length;
  try {
    await Order.insertMany(docsToInsert, { ordered: false });
  } catch (err) {
    if (err.writeErrors) {
      const inserted = err.insertedDocs?.length ?? docsToInsert.length - err.writeErrors.length;
      imported = Math.max(0, inserted);
      for (const we of err.writeErrors) {
        const idx = we.index;
        const item = toImport[idx];
        const isDup = we.code === 11000;
        if (isDup) duplicates++;
        rejectedRows.push({
          row: item?.rowNumber ?? -1,
          orderId: item?.orderId ?? '(unknown)',
          reason: isDup ? 'Order ID already exists in store' : (we.errmsg || 'Database write error'),
        });
      }
    } else {
      throw err;
    }
  }

  rejectedRows.sort((a, b) => a.row - b.row);
  return {
    totalRows: rows.length,
    imported,
    duplicates,
    rejected: rejectedRows.length,
    warnings,
    rejectedRows,
  };
}
