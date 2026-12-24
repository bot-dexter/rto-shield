// Minimal RFC 4180 CSV parser (zero dependencies).
// Handles UTF-8 BOM, CRLF/LF newlines, quoted commas, escaped quotes (""), and multiline quoted fields.

export function parseCsv(text) {
  if (typeof text !== 'string') throw new Error('CSV content must be text');
  const input = text.replace(/^\uFEFF/, '');
  if (!input.trim()) return { headers: [], rows: [] };

  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let lineNumber = 1;
  let rowStartLine = 1;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') lineNumber++;
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        throw new Error(`Unexpected quote on line ${lineNumber}`);
      }
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(field.trim());
      records.push({ rowNumber: rowStartLine, cells: row });
      row = [];
      field = '';
      lineNumber++;
      rowStartLine = lineNumber;
    } else if (ch === '\n') {
      row.push(field.trim());
      records.push({ rowNumber: rowStartLine, cells: row });
      row = [];
      field = '';
      lineNumber++;
      rowStartLine = lineNumber;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error(`Unclosed quoted field starting on line ${rowStartLine}`);
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    records.push({ rowNumber: rowStartLine, cells: row });
  }

  const nonEmpty = records.filter(r => r.cells.some(c => c !== ''));
  if (!nonEmpty.length) return { headers: [], rows: [] };

  const headers = nonEmpty[0].cells;
  const rows = nonEmpty.slice(1);
  return { headers, rows };
}

// Parse ISO dates (YYYY-MM-DD / full ISO) or Indian DD/MM/YYYY and DD-MM-YYYY formats.
export function parseOrderDate(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
      return d;
    }
    return null;
  }

  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
      return d;
    }
    return null;
  }

  const parsed = Date.parse(s);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed);
}

const HEADER_ALIASES = {
  orderId: ['orderid', 'order_id', 'order id', 'id', 'name', 'awb', 'order no', 'order_no'],
  phone: ['phone', 'mobile', 'customer_phone', 'customer phone', 'contact', 'phone_number', 'mobile_number'],
  address: ['address', 'shipping_address', 'shipping address', 'full_address', 'full address', 'delivery_address'],
  pincode: ['pincode', 'pin', 'pin_code', 'postal_code', 'zip', 'zipcode', 'shipping_zip'],
  amount: ['amount', 'total', 'order_value', 'order value', 'price', 'grand_total', 'cod_amount'],
  payment: ['payment', 'payment_method', 'payment method', 'payment_mode', 'mode', 'gateway'],
  status: ['status', 'outcome', 'delivery_status', 'delivery status', 'order_status', 'rto_status'],
  product: ['product', 'product_name', 'product name', 'item', 'sku', 'title', 'item_name'],
  orderedAt: ['orderedat', 'ordered_at', 'order_date', 'order date', 'date', 'created_at', 'created at'],
};

export function suggestMapping(headers) {
  const mapping = {};
  const normalized = headers.map(h => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const aliasSet = new Set(aliases.map(a => a.replace(/[\s-]+/g, '_')));
    const idx = normalized.findIndex(h => aliasSet.has(h));
    if (idx !== -1) mapping[field] = headers[idx];
  }
  return mapping;
}
