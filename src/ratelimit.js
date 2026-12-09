/**
 * Small fixed-window limiter, in memory.
 *
 * Deliberately per-process: with more than one Railway instance the effective
 * limit multiplies by the instance count. That's fine for slowing down signup
 * abuse; anything that needs a hard guarantee wants Redis or a database counter.
 */
const buckets = new Map();

export function rateLimit({ windowMs = 60_000, max = 10, key = (req) => req.ip } = {}) {
  return (req, res, next) => {
    const k = key(req);
    const now = Date.now();
    const b = buckets.get(k);

    if (!b || now > b.resetAt) {
      buckets.set(k, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (b.count >= max) {
      const retry = Math.ceil((b.resetAt - now) / 1000);
      return res.status(429).set('Retry-After', String(retry)).send('Too many requests. Try again shortly.');
    }
    b.count += 1;
    next();
  };
}

/** Stops the map growing without bound in a long-running process. */
export function sweepRateLimiter(now = Date.now()) {
  for (const [k, b] of buckets) if (now > b.resetAt) buckets.delete(k);
}

export function _resetRateLimiter() {
  buckets.clear();
}

if (!process.env.TR_NO_SWEEP) {
  const t = setInterval(() => sweepRateLimiter(), 60_000);
  if (typeof t.unref === 'function') t.unref(); // never hold the process open
}
