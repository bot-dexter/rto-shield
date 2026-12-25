import { useEffect, useState } from 'react';

function fmtRate(rate) {
  return rate === null || rate === undefined ? '—' : `${rate}%`;
}

export default function AnalyticsPanel({ call, refreshKey }) {
  const [open, setOpen] = useState(true);
  const [threshold, setThreshold] = useState(60);
  const [payment, setPayment] = useState('ALL');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ threshold: String(threshold), payment });
    call(`/api/analytics?${params.toString()}`)
      .then(result => {
        if (!cancelled) setData(result);
      })
      .catch(err => {
        if (!cancelled && err.status !== 401) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, threshold, payment, refreshKey]);

  const summary = data?.summary;
  const bt = data?.backtest;

  return (
    <section className="panel">
      <div className="panel-head analytics-head">
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? 'Hide analytics & backtest' : 'Show analytics & backtest'}
        </button>
        {open && (
          <div className="analytics-controls">
            <label>
              Flag threshold (&ge;):{' '}
              <select
                aria-label="Flag threshold"
                value={threshold}
                onChange={e => setThreshold(Number(e.target.value))}
              >
                <option value={35}>35 (Medium+)</option>
                <option value={60}>60 (High risk)</option>
                <option value={80}>80 (Very high)</option>
              </select>
            </label>
            <label>
              Payment:{' '}
              <select
                aria-label="Payment filter"
                value={payment}
                onChange={e => setPayment(e.target.value)}
              >
                <option value="ALL">All</option>
                <option value="COD">COD only</option>
                <option value="PREPAID">Prepaid only</option>
              </select>
            </label>
          </div>
        )}
      </div>

      {open && (
        <div className="analytics-body">
          {error && <p role="alert" className="error">{error}</p>}
          {loading && !data && <p className="hint">Loading analytics...</p>}

          {summary && bt && (
            <>
              <p className="hint">
                Across all <b>{summary.totalOrders}</b> matching order(s):{' '}
                <b>{summary.completed}</b> completed ({summary.delivered} delivered, {summary.refused} refused),{' '}
                {summary.pending} pending. Overall return rate: <b>{fmtRate(summary.returnRate)}</b>.
              </p>

              <div className="backtest-grid">
                <div className="metric-card caught">
                  <small>Flagged &amp; refused (caught)</small>
                  <strong>{bt.flaggedAndRefused}</strong>
                </div>
                <div className="metric-card false-alarm">
                  <small>Flagged but delivered (false alarm)</small>
                  <strong>{bt.flaggedButDelivered}</strong>
                </div>
                <div className="metric-card missed">
                  <small>Missed refusals (not flagged)</small>
                  <strong>{bt.missedRefusals}</strong>
                </div>
                <div className="metric-card passed">
                  <small>Not flagged &amp; delivered</small>
                  <strong>{bt.passedAndDelivered}</strong>
                </div>
              </div>

              <p className="hint">
                Rule backtest at score &ge; <b>{bt.threshold}</b>:{' '}
                <b>{bt.flagged}</b> flagged ({fmtRate(bt.precision)} were actually refused — precision).{' '}
                Of <b>{bt.actuallyRefused}</b> total refusals, <b>{fmtRate(bt.recall)}</b> were caught (recall) and{' '}
                <b>{bt.missedRefusals}</b> were missed.
              </p>

              {bt.smallSampleWarning && (
                <small className="warning-note">
                  Small sample ({bt.completed} completed orders, fewer than 30). Treat percentages cautiously until more real delivery outcomes are recorded.
                </small>
              )}

              <div className="breakdown-grid">
                <div>
                  <h3>Return rate by pincode</h3>
                  {!data.byPincode.length ? (
                    <p className="hint">No orders yet.</p>
                  ) : (
                    <table>
                      <thead>
                        <tr><th>Pincode</th><th>Done</th><th>Refused</th><th>Rate</th></tr>
                      </thead>
                      <tbody>
                        {data.byPincode.map(row => (
                          <tr key={row.pincode}>
                            <td>{row.pincode}</td>
                            <td>{row.completed}</td>
                            <td>{row.refused}</td>
                            <td>{fmtRate(row.returnRate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div>
                  <h3>Return rate by product</h3>
                  {!data.byProduct.length ? (
                    <p className="hint">No orders yet.</p>
                  ) : (
                    <table>
                      <thead>
                        <tr><th>Product</th><th>Done</th><th>Refused</th><th>Rate</th></tr>
                      </thead>
                      <tbody>
                        {data.byProduct.map(row => (
                          <tr key={row.product}>
                            <td>{row.product}</td>
                            <td>{row.completed}</td>
                            <td>{row.refused}</td>
                            <td>{fmtRate(row.returnRate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
