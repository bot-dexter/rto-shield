// Simple fixed-window in-memory rate limiter (zero dependencies).
// Note: for multi-instance production deployments, replace with Redis or edge rate limiting.

export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 20,
  keyFn = req => req.ip || req.socket?.remoteAddress || 'unknown',
} = {}) {
  const buckets = new Map();

  function prune(now) {
    if (buckets.size < 1000) return;
    for (const [k, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(k);
    }
  }

  return function rateLimit(req, res, next) {
    const now = Date.now();
    prune(now);
    const key = keyFn(req);
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count++;
    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: 'Too many attempts. Please try again later.' });
    }
    next();
  };
}
