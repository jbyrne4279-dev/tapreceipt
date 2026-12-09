import { createHmac, createHash, timingSafeEqual, randomBytes } from 'node:crypto';

const COOKIE = 'tr_session';
const MAX_AGE_SECONDS = 8 * 60 * 60;

/** Server secret for signing session cookies. */
function sessionSecret() {
  const s = process.env.SESSION_SECRET;
  if (s) return s;
  // Dev/test only: a per-process secret, so sessions simply don't survive a restart.
  if (!globalThis.__trDevSecret) globalThis.__trDevSecret = randomBytes(32).toString('hex');
  return globalThis.__trDevSecret;
}

export const hashToken = (token) => createHash('sha256').update(token, 'utf8').digest('hex');

export function constantTimeEqual(a, b) {
  const ab = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Session value: `<shopId>.<expiryEpoch>.<hmac>`. */
export function issueSession(shopId) {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS;
  const base = `${shopId}.${exp}`;
  const sig = createHmac('sha256', sessionSecret()).update(base).digest('hex');
  return `${base}.${sig}`;
}

export function readSession(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [shopId, exp, sig] = parts;
  const expected = createHmac('sha256', sessionSecret()).update(`${shopId}.${exp}`).digest('hex');
  if (!constantTimeEqual(sig, expected)) return null;
  if (Number(exp) * 1000 < Date.now()) return null;
  return { shopId };
}

/** Minimal Cookie header parser — avoids a dependency for one header. */
export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function setSessionCookie(res, shopId) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  // SameSite=Strict is also what keeps cross-site form posts from acting as this shop.
  res.append(
    'Set-Cookie',
    `${COOKIE}=${issueSession(shopId)}; HttpOnly; Path=/admin; SameSite=Strict; Max-Age=${MAX_AGE_SECONDS}${secure}`,
  );
}

export function clearSessionCookie(res) {
  res.append('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/admin; SameSite=Strict; Max-Age=0`);
}

/** Express middleware: requires a valid session matching :shopId in the path. */
export function requireShopSession(req, res, next) {
  const session = readSession(parseCookies(req.headers.cookie)[COOKIE]);
  if (!session || session.shopId !== req.params.shopId) {
    return res.redirect(302, `/admin/${encodeURIComponent(req.params.shopId)}/login`);
  }
  req.shopId = session.shopId;
  next();
}

export { COOKIE };
