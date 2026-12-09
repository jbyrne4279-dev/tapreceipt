/**
 * Guards the tap URL, which is public by design — it's printed on a card sitting
 * on the counter. Anyone can scan it, so anyone can try to claim the next
 * customer's receipt before they do.
 *
 * The signal we lean on: a real customer taps once, right after paying, and
 * almost always succeeds. Someone fishing for other people's receipts misses
 * over and over, because most of the time no unclaimed payment exists. So
 * consecutive misses from the same source on the same till earn an escalating
 * cooldown, while a success clears the record.
 *
 * Deliberate trade-offs:
 *  - Keyed by IP, and shop WiFi puts every customer behind one NAT address. The
 *    thresholds are therefore generous: a handful of genuine customers missing
 *    in a row still won't trip it.
 *  - In memory, so it resets on deploy and doesn't span instances. It raises the
 *    cost of the attack; it does not make it impossible, and an attacker who
 *    rotates IPs defeats it. See README.
 */

const MISS_LIMIT = 4; // consecutive misses on one till before a cooldown
const MISS_WINDOW_MS = 10 * 60 * 1000; // misses older than this are forgotten
const COOLDOWNS_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];

const state = new Map(); // key -> { misses, firstMissAt, blockedUntil, strikes }

const keyOf = (ip, shopId, tillId) => `${ip}|${shopId}|${tillId}`;

/** Call before attempting a claim. Returns { blocked, retryAfterSeconds }. */
export function checkClaim(ip, shopId, tillId, now = Date.now()) {
  const s = state.get(keyOf(ip, shopId, tillId));
  if (!s) return { blocked: false };
  if (s.blockedUntil && now < s.blockedUntil) {
    return { blocked: true, retryAfterSeconds: Math.ceil((s.blockedUntil - now) / 1000) };
  }
  return { blocked: false };
}

/** A claim found nothing. Returns true if this miss triggered a new block. */
export function recordMiss(ip, shopId, tillId, now = Date.now()) {
  const key = keyOf(ip, shopId, tillId);
  const s = state.get(key) ?? { misses: 0, firstMissAt: now, blockedUntil: 0, strikes: 0 };

  // A long gap means this is a fresh sequence, not continued probing.
  if (now - s.firstMissAt > MISS_WINDOW_MS) {
    s.misses = 0;
    s.firstMissAt = now;
  }
  s.misses += 1;

  let justBlocked = false;
  if (s.misses >= MISS_LIMIT) {
    const cooldown = COOLDOWNS_MS[Math.min(s.strikes, COOLDOWNS_MS.length - 1)];
    s.blockedUntil = now + cooldown;
    s.strikes += 1;
    s.misses = 0;
    s.firstMissAt = now;
    justBlocked = true;
  }
  state.set(key, s);
  return justBlocked;
}

/** A claim succeeded — a real customer. Clear their record. */
export function recordHit(ip, shopId, tillId) {
  state.delete(keyOf(ip, shopId, tillId));
}

export function sweepClaimGuard(now = Date.now()) {
  for (const [k, s] of state) {
    const idle = now - Math.max(s.firstMissAt, s.blockedUntil);
    if (idle > MISS_WINDOW_MS * 2) state.delete(k);
  }
}

export function _resetClaimGuard() {
  state.clear();
}

if (!process.env.TR_NO_SWEEP) {
  const t = setInterval(() => sweepClaimGuard(), 5 * 60_000);
  if (typeof t.unref === 'function') t.unref();
}
