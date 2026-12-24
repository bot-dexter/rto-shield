import { useState } from 'react';

const REQUIRED_FIELDS = [
  ['orderId', 'Order ID'],
  ['phone', 'Phone'],
  ['address', 'Address'],
  ['pincode', 'Pincode'],
  ['amount', 'Amount'],
  ['payment', 'Payment'],
];

const OPTIONAL_FIELDS = [
  ['status', 'Status (optional)'],
  ['product', 'Product (optional)'],
  ['orderedAt', 'Order date (optional)'],
];

const ALIASES = {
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

const SYNTHETIC_SAMPLE_CSV = `Order ID,Order Date,Mobile,Shipping Address,PIN,Grand Total,Payment Mode,Outcome,Product Name
SYN-1005,2026-01-12,9000000101,"12, Second Floor, Main Market Road, Delhi",110001,1499,COD,delivered,Cotton Kurta
SYN-1001,2026-01-02,+91 90000-00101,"12, Second Floor, Main Market Road, Delhi",110001,999,COD,refused,Cotton Kurta
SYN-1002,2026-01-04,9000000102,"45 MG Road, Indiranagar, Bengaluru",560038,2499,COD,delivered,Leather Wallet
SYN-1003,2026-01-06,9000000103,"Near temple",800001,2999,COD,refused,Wireless Earbuds
SYN-1004,2026-01-08,09000000101,"12, Second Floor, Main Market Road, Delhi",110001,1299,COD,pending,Linen Shirt
SYN-1006,2026-01-10,9000000104,"Flat 4B, Green Park Extension, New Delhi",110016,3200,PREPAID,delivered,Ceramic Mug Set
SYN-1003,2026-01-11,9000000103,"Near temple",800001,2999,COD,refused,Wireless Earbuds
SYN-1007,2026-01-12,123,"Short",400001,500,COD,pending,Phone Case
SYN-1008,2026-01-13,9000000105,"22 Park Street, Kolkata, West Bengal",700016,0,COD,pending,Canvas Tote
`;

// Read only the first non-empty line to preview header columns cleanly (handles quotes + BOM).
function parseHeaderLine(text) {
  const input = text.replace(/^\uFEFF/, '');
  const headers = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') { headers.push(field.trim()); field = ''; }
    else if (ch === '\r' || ch === '\n') {
      headers.push(field.trim());
      if (headers.some(Boolean)) return headers;
      headers.length = 0;
      field = '';
      if (ch === '\r' && input[i + 1] === '\n') i++;
    } else field += ch;
  }
  if (field || headers.length) headers.push(field.trim());
  return headers.filter((_, i) => headers.some(Boolean) || i > 0);
}

function autoMap(headers) {
  const next = {};
  const normalized = headers.map(h => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  for (const [field, names] of Object.entries(ALIASES)) {
    const nameSet = new Set(names.map(n => n.replace(/[\s-]+/g, '_')));
    const idx = normalized.findIndex(h => nameSet.has(h));
    if (idx !== -1) next[field] = headers[idx];
  }
  return next;
}

export default function ImportPanel({ call, onImported, busy, setBusy, setError }) {
  const [open, setOpen] = useState(false);
  const [fileName, setFileName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState([]);
  const [mapping, setMapping] = useState({});
  const [report, setReport] = useState(null);

  async function onFile(e) {
    const file = e.target.files?.[0];
    setReport(null);
    setError('');
    if (!file) return;
    const text = await file.text();
    const cols = parseHeaderLine(text).filter(Boolean);
    if (!cols.length) {
      setError('Could not read column headers from this CSV file');
      return;
    }
    setFileName(file.name);
    setCsvText(text);
    setHeaders(cols);
    setMapping(autoMap(cols));
  }

  function downloadSample() {
    const blob = new Blob([SYNTHETIC_SAMPLE_CSV], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'synthetic-orders-sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const allRequiredMapped = REQUIRED_FIELDS.every(([key]) => Boolean(mapping[key]));

  async function submitImport(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await call('/api/orders/import', 'POST', { csvText, mapping });
      setReport(result);
      await onImported();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? 'Hide CSV import' : 'Import past orders (CSV)'}
        </button>
        {open && (
          <button type="button" className="secondary" onClick={downloadSample}>
            Download synthetic sample CSV
          </button>
        )}
      </div>

      {open && (
        <div className="import-body">
          <p className="hint">
            Upload past orders as CSV. Orders are sorted by date and scored using only earlier completed orders.
            Raw phone numbers are normalized for matching and never shown in reports.
          </p>
          <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={onFile} />

          {headers.length > 0 && (
            <form className="mapping-form" onSubmit={submitImport}>
              <p className="hint">Map columns from <b>{fileName}</b> ({headers.length} columns found):</p>
              <div className="mapping-grid">
                {[...REQUIRED_FIELDS, ...OPTIONAL_FIELDS].map(([key, label]) => (
                  <label key={key}>
                    <span>{label}</span>
                    <select
                      value={mapping[key] || ''}
                      onChange={e => setMapping({ ...mapping, [key]: e.target.value })}
                    >
                      <option value="">-- not mapped --</option>
                      {headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <button disabled={busy || !allRequiredMapped}>
                {busy ? 'Importing...' : 'Import orders'}
              </button>
            </form>
          )}

          {report && (
            <div className="import-report" role="status">
              <p>
                <b>Import complete:</b> {report.imported} imported, {report.duplicates} duplicate(s),{' '}
                {report.rejected} rejected (of {report.totalRows} rows).
              </p>
              {report.warnings?.map((w, i) => <small key={i} className="hint">{w}</small>)}
              {report.rejectedRows?.length > 0 && (
                <table>
                  <thead>
                    <tr><th>Row</th><th>Order ID</th><th>Reason</th></tr>
                  </thead>
                  <tbody>
                    {report.rejectedRows.map((r, i) => (
                      <tr key={i}>
                        <td>{r.row}</td>
                        <td>{r.orderId}</td>
                        <td>{r.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
