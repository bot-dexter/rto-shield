import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseOrderDate, suggestMapping } from './csv.js';

test('parseCsv handles UTF-8 BOM, CRLF, quoted commas, escaped quotes, and blank lines', () => {
  const raw = '\uFEFFOrder ID,Address,Note\r\nORD-1,"12, Main ""Market"" Road, Delhi",ok\r\n\r\nORD-2,"Flat 4\nGreen Park",second\r\n';
  const { headers, rows } = parseCsv(raw);
  assert.deepEqual(headers, ['Order ID', 'Address', 'Note']);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].rowNumber, 2);
  assert.deepEqual(rows[0].cells, ['ORD-1', '12, Main "Market" Road, Delhi', 'ok']);
  assert.equal(rows[1].rowNumber, 4);
  assert.deepEqual(rows[1].cells, ['ORD-2', 'Flat 4\nGreen Park', 'second']);
});

test('parseCsv rejects unclosed quotes cleanly', () => {
  assert.throws(() => parseCsv('Order ID,Address\nORD-1,"unclosed'), /Unclosed quoted field/);
});

test('parseOrderDate accepts ISO and Indian DD/MM/YYYY formats and rejects invalid calendar dates', () => {
  assert.equal(parseOrderDate('2026-01-05').toISOString().slice(0, 10), '2026-01-05');
  assert.equal(parseOrderDate('05/01/2026').toISOString().slice(0, 10), '2026-01-05');
  assert.equal(parseOrderDate('5-1-2026').toISOString().slice(0, 10), '2026-01-05');
  assert.equal(parseOrderDate('31/02/2026'), null);
  assert.equal(parseOrderDate('2026-13-01'), null);
  assert.equal(parseOrderDate('not-a-date'), null);
});

test('suggestMapping auto-matches common D2C export headers', () => {
  const mapping = suggestMapping(['Order ID', 'Order Date', 'Mobile', 'Shipping Address', 'PIN', 'Grand Total', 'Payment Mode', 'Outcome', 'Product Name']);
  assert.deepEqual(mapping, {
    orderId: 'Order ID',
    orderedAt: 'Order Date',
    phone: 'Mobile',
    address: 'Shipping Address',
    pincode: 'PIN',
    amount: 'Grand Total',
    payment: 'Payment Mode',
    status: 'Outcome',
    product: 'Product Name',
  });
});
