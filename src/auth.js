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

/**
 * Session value: `<base64url(json)>.<hmac>`.
 *
 * It carries who is signed in as well as which shop, so the audit log can name
 * a person rather than just "someone with the password". JSON rather than
 * dot-joined fields because labels can contain anything.
 */
export function issueSession(shopId, actor = {}) {
  const body = {
    s: shopId,
    t: actor.tokenId ?? null,
    l: actor.label ?? null,
    e: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = createHmac('sha256', sessionSecret()).update(encoded).digest('hex');
  return `${encoded}.${sig}`;
}

export function readSession(value) {
  if (typeof value !== 'string') return null;
  const i = value.lastIndexOf('.');
  if (i < 0) return null;
  const encoded = value.slice(0, i);
  const sig = value.slice(i + 1);

  const expected = createHmac('sha256', sessionSecret()).update(encoded).digest('hex');
  if (!constantTimeEqual(sig, expected)) return null;

  let body;
  try {
    body = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!body?.s || !body?.e || Number(body.e) * 1000 < Date.now()) return null;
  return { shopId: body.s, tokenId: body.t ?? null, label: body.l ?? null };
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

export function setSessionCookie(res, shopId, actor = {}) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  // SameSite=Strict is also what keeps cross-site form posts from acting as this shop.
  res.append(
    'Set-Cookie',
    `${COOKIE}=${issueSession(shopId, actor)}; HttpOnly; Path=/admin; SameSite=Strict; Max-Age=${MAX_AGE_SECONDS}${secure}`,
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
  req.actor = session.label ?? 'Owner';
  req.tokenId = session.tokenId ?? null;
  next();
}

export { COOKIE };
