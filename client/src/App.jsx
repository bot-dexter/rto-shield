import { useEffect, useState } from 'react';

const empty = { orderId: '', phone: '', address: '', pincode: '', amount: '', payment: 'COD' };
const labels = { orderId: 'Order ID', phone: 'Phone', address: 'Full address', pincode: 'Pincode', amount: 'Amount (₹)' };

export default function App() {
  const [orders, setOrders] = useState([]);
  const [form, setForm] = useState(empty);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function call(url, method = 'GET', body) {
    const options = { method };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not reach the server');
    return data;
  }

  const load = () =>
    call('/api/orders')
      .then(setOrders)
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));

  useEffect(() => { load(); }, []);

  async function run(action) {
    setError('');
    setBusy(true);
    try { await action(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  const add = e => {
    e.preventDefault();
    run(async () => {
      await call('/api/orders', 'POST', { ...form, amount: Number(form.amount) });
      setForm(empty);
    });
  };

  const done = orders.filter(o => o.status !== 'pending');
  const refused = done.filter(o => o.status === 'refused').length;

  return (
    <main>
      <h1>RTO Shield</h1>
      <p>
        {orders.filter(o => o.level === 'high' && o.status === 'pending').length} high-risk orders to confirm.
        {' '}Return rate (latest {orders.length} orders): {done.length ? Math.round((refused / done.length) * 100) + '%' : 'no results yet'}.
      </p>
      <form onSubmit={add}>
        {Object.entries(labels).map(([key, label]) => (
          <input
            key={key}
            required
            type={key === 'amount' ? 'number' : 'text'}
            min={key === 'amount' ? '1' : undefined}
            step={key === 'amount' ? 'any' : undefined}
            aria-label={label}
            placeholder={label}
            value={form[key]}
            onChange={e => setForm({ ...form, [key]: e.target.value })}
          />
        ))}
        <select aria-label="Payment" value={form.payment} onChange={e => setForm({ ...form, payment: e.target.value })}>
          <option>COD</option><option>PREPAID</option>
        </select>
        <button disabled={busy}>{busy ? 'Saving...' : 'Add order'}</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {loading && <p>Loading orders...</p>}
      {!loading && !orders.length && <p>No orders yet. Add one above to see its risk score.</p>}
      <ul>
        {orders.map(o => (
          <li key={o._id} className={o.level}>
            <strong>{o.score}</strong>
            <div>
              <b>{o.orderId}</b>, ₹{o.amount}, {o.payment}, {o.pincode}
              {o.phoneMasked ? `, ${o.phoneMasked}` : ''}
              <small>{o.level} risk: {o.reasons.join(', ')}</small>
            </div>
            <select
              disabled={busy}
              aria-label={`Status of ${o.orderId}`}
              value={o.status}
              onChange={e => run(() => call(`/api/orders/${o._id}`, 'PATCH', { status: e.target.value }))}
            >
              <option>pending</option><option>delivered</option><option>refused</option>
            </select>
          </li>
        ))}
      </ul>
    </main>
  );
}
