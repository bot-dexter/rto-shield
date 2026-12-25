import { useEffect, useState } from 'react';

export default function WebhookJobsPanel({ call, refreshKey }) {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(null);
  const [newSecret, setNewSecret] = useState('');
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadAll() {
    setError('');
    try {
      const [s, j] = await Promise.all([
        call('/api/webhook/settings'),
        call('/api/jobs'),
      ]);
      setSettings(s);
      setJobs(j);
    } catch (err) {
      if (err.status !== 401) setError(err.message);
    }
  }

  useEffect(() => {
    if (open) loadAll();
  }, [open, refreshKey]);

  async function rotateSecret() {
    setError('');
    setBusy(true);
    try {
      const result = await call('/api/webhook/secret/rotate', 'POST');
      setSettings({
        configured: result.configured,
        endpoint: result.endpoint,
        secretHint: result.secretHint,
      });
      setNewSecret(result.secret);
    } catch (err) {
      if (err.status !== 401) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function retryJob(id) {
    setError('');
    setBusy(true);
    try {
      await call(`/api/jobs/${id}/retry`, 'POST');
      await loadAll();
    } catch (err) {
      if (err.status !== 401) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head analytics-head">
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? 'Hide webhook & confirmation queue' : 'Webhook & confirmation queue'}
        </button>
        {open && (
          <button type="button" className="secondary" disabled={busy} onClick={loadAll}>
            Refresh
          </button>
        )}
      </div>

      {open && (
        <div className="analytics-body">
          {error && <p role="alert" className="error">{error}</p>}

          {settings && (
            <div className="webhook-box">
              <p className="hint">
                Webhook endpoint: <code>{settings.endpoint}</code>
              </p>
              <p className="hint">
                Signing secret: {settings.configured ? <b>configured ({settings.secretHint})</b> : 'not generated yet'}.
                Send <code>X-RTO-Timestamp</code>, <code>X-RTO-Signature</code> (HMAC-SHA256 of{' '}
                <code>timestamp.rawBody</code>), and <code>X-Idempotency-Key</code>.
              </p>
              <div>
                <button type="button" disabled={busy} onClick={rotateSecret}>
                  {settings.configured ? 'Rotate webhook secret' : 'Generate webhook secret'}
                </button>
              </div>
              {newSecret && (
                <div className="secret-reveal" role="status">
                  <small>Copy this secret now — it will not be shown again:</small>
                  <code>{newSecret}</code>
                </div>
              )}
            </div>
          )}

          <div>
            <h3>COD confirmation jobs (mock provider)</h3>
            <small className="hint">
              High-risk pending COD orders enqueue a confirmation job with exponential backoff retries (max 3 attempts).
              Uses a mock provider — no real SMS or WhatsApp messages are sent.
            </small>
            {!jobs.length ? (
              <p className="hint" style={{ marginTop: '.4rem' }}>No confirmation jobs queued yet.</p>
            ) : (
              <table>
                <thead>
                  <tr><th>Order ID</th><th>Status</th><th>Attempts</th><th>Details</th><th></th></tr>
                </thead>
                <tbody>
                  {jobs.map(j => (
                    <tr key={j._id}>
                      <td>{j.orderId}</td>
                      <td><span className={`job-badge ${j.status}`}>{j.status}</span></td>
                      <td>{j.attempts}/{j.maxAttempts}</td>
                      <td>{j.providerMessageId || j.lastError || 'Waiting for worker'}</td>
                      <td>
                        {j.status === 'dead' && (
                          <button type="button" disabled={busy} onClick={() => retryJob(j._id)}>
                            Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
