/**
 * Remembers, on the customer's own device, which receipt a tap just handed
 * over.
 *
 * Without this a weak signal destroys a receipt. The claim happens on the
 * server, then the redirect goes back over the air: if that response never
 * arrives, the sale is marked claimed but nobody ever saw it, and a second tap
 * answers "no recent receipt" for good. In a basement or a thick-walled shop
 * that is not an edge case.
 *
 * So the phone that claimed a receipt can always get it back for a while.
 * Another phone cannot — it has no cookie — so the protection that stops the
 * next customer in the queue seeing someone else's shopping is untouched.
 *
 * Signed only to keep malformed values out of the redirect. It grants nothing
 * new: a receipt URL is already openable by anyone holding its id.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE = 'tr_last';
// Kept for a week rather than minutes. It costs nothing: a genuine new
// purchase is always claimed first and only falls back to this, and the cookie
// is on the customer's own phone naming a receipt they were already given. A
// short life only meant losing the receipt sooner.
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

const secret = () =>
  process.env.SESSION_SECRET?.trim() || 'tapreceipt-dev-only-not-for-production';

const sign = (value) => createHmac('sha256', secret()).update(value).digest('hex').slice(0, 32);

export function rememberClaim(res, shopId, tillId, receiptId) {
  const body = Buffer.from(JSON.stringify({
    s: shopId, t: tillId, r: receiptId, e: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS,
  }), 'utf8').toString('base64url');
  res.append(
    'Set-Cookie',
    `${COOKIE}=${body}.${sign(body)}; HttpOnly; Path=/r; SameSite=Lax; Max-Age=${MAX_AGE_SECONDS}`
      + (process.env.NODE_ENV === 'production' ? '; Secure' : ''),
  );
}

/** The receipt this device just claimed at this till, or null. */
export function lastClaim(req, shopId, tillId) {
  const raw = (req.headers.cookie ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!raw) return null;

  const [body, sig] = raw.split('.');
  if (!body || !sig) return null;
  const expected = sign(body);
  if (sig.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;

  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed?.r || Number(parsed.e) * 1000 < Date.now()) return null;
  if (parsed.s !== shopId || parsed.t !== tillId) return null;
  return parsed.r;
}
