import { useEffect, useState } from 'react';
import AnalyticsPanel from './AnalyticsPanel.jsx';
import ImportPanel from './ImportPanel.jsx';
import WebhookJobsPanel from './WebhookJobsPanel.jsx';

const emptyOrder = { orderId: '', phone: '', address: '', pincode: '', product: '', amount: '', payment: 'COD' };
const emptyAuth = { storeName: '', email: '', password: '' };
const orderLabels = {
  orderId: 'Order ID',
  phone: 'Phone',
  address: 'Full address',
  pincode: 'Pincode',
  product: 'Product (optional)',
  amount: 'Amount (₹)',
};

export default function App() {
  const [store, setStore] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState(emptyAuth);

  const [orders, setOrders] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [form, setForm] = useState(emptyOrder);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  async function call(url, method = 'GET', body) {
    const options = { method, credentials: 'same-origin' };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      setStore(null);
      setOrders([]);
    }
    if (!res.ok) {
      const err = new Error(data.error || 'Could not reach the server');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const loadOrders = () => {
    setLoading(true);
    return call('/api/orders')
      .then(list => {
        setOrders(list);
        setRefreshKey(k => k + 1);
      })
      .catch(e => {
        if (e.status !== 401) setError(e.message);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    call('/api/auth/me')
      .then(data => {
        setStore(data.store);
        return loadOrders();
      })
      .catch(() => {
        setStore(null);
      })
      .finally(() => setAuthChecked(true));
  }, []);

  async function submitAuth(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const endpoint = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const payload = authMode === 'signup'
        ? authForm
        : { email: authForm.email, password: authForm.password };
      const data = await call(endpoint, 'POST', payload);
      setStore(data.store);
      setAuthForm(emptyAuth);
      await loadOrders();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setError('');
    setBusy(true);
    try {
      await call('/api/auth/logout', 'POST');
    } finally {
      setStore(null);
      setOrders([]);
      setForm(emptyOrder);
      setBusy(false);
    }
  }

  async function run(action) {
    setError('');
    setBusy(true);
    try { await action(); await loadOrders(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  const add = e => {
    e.preventDefault();
    run(async () => {
      await call('/api/orders', 'POST', { ...form, amount: Number(form.amount) });
      setForm(emptyOrder);
    });
  };

  if (!authChecked) {
    return (
      <main>
        <h1>RTO Shield</h1>
        <p>Checking session...</p>
      </main>
    );
  }

  if (!store) {
    return (
      <main className="auth-shell">
        <h1>RTO Shield</h1>
        <p>Sign in to manage COD risk scoring for your store.</p>
        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={authMode === 'login'}
            className={authMode === 'login' ? 'active' : ''}
            onClick={() => { setAuthMode('login'); setError(''); }}
          >
            Log in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authMode === 'signup'}
            className={authMode === 'signup' ? 'active' : ''}
            onClick={() => { setAuthMode('signup'); setError(''); }}
          >
            Sign up
          </button>
        </div>
        <form className="auth-form" onSubmit={submitAuth}>
          {authMode === 'signup' && (
            <input
              required
              minLength={2}
              aria-label="Store name"
              placeholder="Store name"
              value={authForm.storeName}
              onChange={e => setAuthForm({ ...authForm, storeName: e.target.value })}
            />
          )}
          <input
            required
            type="email"
            aria-label="Email"
            placeholder="Email"
            autoComplete="email"
            value={authForm.email}
            onChange={e => setAuthForm({ ...authForm, email: e.target.value })}
          />
          <input
            required
            type="password"
            minLength={authMode === 'signup' ? 8 : undefined}
            aria-label="Password"
            placeholder={authMode === 'signup' ? 'Password (min 8 chars)' : 'Password'}
            autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
            value={authForm.password}
            onChange={e => setAuthForm({ ...authForm, password: e.target.value })}
          />
          <button disabled={busy}>
            {busy ? 'Please wait...' : authMode === 'signup' ? 'Create store account' : 'Log in'}
          </button>
        </form>
        {error && <p role="alert" className="error">{error}</p>}
      </main>
    );
  }

  const highRiskPending = orders.filter(o => o.level === 'high' && o.status === 'pending').length;
  const done = orders.filter(o => o.status !== 'pending');
  const refused = done.filter(o => o.status === 'refused').length;

  return (
    <main>
      <header className="topbar">
        <div>
          <h1>RTO Shield</h1>
          <small>{store.storeName} ({store.email})</small>
        </div>
        <button type="button" disabled={busy} onClick={logout}>Log out</button>
      </header>
      <p>
        {highRiskPending} high-risk {highRiskPending === 1 ? 'order' : 'orders'} to confirm.
        {' '}Return rate (latest {orders.length} {orders.length === 1 ? 'order' : 'orders'}): {done.length ? Math.round((refused / done.length) * 100) + '%' : 'no results yet'}.
      </p>
      <form onSubmit={add}>
        {Object.entries(orderLabels).map(([key, label]) => (
          <input
            key={key}
            required={key !== 'product'}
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

      <ImportPanel call={call} onImported={loadOrders} busy={busy} setBusy={setBusy} setError={setError} />

      <AnalyticsPanel call={call} refreshKey={refreshKey} />

      <WebhookJobsPanel call={call} refreshKey={refreshKey} />

      {error && <p role="alert" className="error">{error}</p>}
      {loading && <p>Loading orders...</p>}
      {!loading && !orders.length && <p>No orders yet. Add one above or import a CSV to see risk scores.</p>}
      <ul>
        {orders.map(o => (
          <li key={o._id} className={o.level}>
            <strong>{o.score}</strong>
            <div>
              <b>{o.orderId}</b>, ₹{o.amount}, {o.payment}, {o.pincode}
              {o.product ? `, ${o.product}` : ''}
              {o.phoneMasked ? `, ${o.phoneMasked}` : ''}
              {o.orderedAt ? ` · ${new Date(o.orderedAt).toLocaleDateString('en-IN')}` : ''}
              {o.source === 'csv' ? ' [CSV]' : o.source === 'webhook' ? ' [Webhook]' : ''}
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
