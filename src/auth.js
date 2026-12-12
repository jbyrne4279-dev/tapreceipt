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
    r: actor.role === 'staff' ? 'staff' : 'owner',
    e: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = createHmac('sha256', sessionSecret()).update(encoded).digest('hex');
  return `${encoded}.${sig}`;
}

/**
 * A session for a whole group.
 *
 * Head office should not have to collect a token per branch, so this opens the
 * group view and every shop inside it. Which shops those are is resolved from
 * the database on each request rather than baked into the cookie: a branch
 * sold or closed must stop being reachable immediately, not when the cookie
 * happens to expire.
 */
export function issueGroupSession(groupId, name) {
  const body = {
    g: groupId,
    n: name ?? null,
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
  if (!body?.e || Number(body.e) * 1000 < Date.now()) return null;
  if (body.g) {
    return { groupId: body.g, groupName: body.n ?? null, shopId: null, role: 'owner' };
  }
  if (!body?.s) return null;
  // Anything that is not exactly 'owner' is treated as staff. A tampered or
  // pre-roles cookie therefore lands on the lesser privilege, not the greater
  // one — except that the signature already makes tampering impossible, so
  // this only governs sessions issued before roles existed.
  return {
    shopId: body.s,
    tokenId: body.t ?? null,
    label: body.l ?? null,
    role: body.r === 'staff' ? 'staff' : 'owner',
  };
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

/**
 * A group session has to reach both /group and /admin, so unlike a shop
 * session it is not scoped to /admin. SameSite stays Strict: the cookie is
 * still what authorises form posts.
 */
export function setGroupSessionCookie(res, groupId, name) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append(
    'Set-Cookie',
    `${COOKIE}=${issueGroupSession(groupId, name)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${MAX_AGE_SECONDS}${secure}`,
  );
}

export function clearSessionCookie(res) {
  res.append('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/admin; SameSite=Strict; Max-Age=0`);
}

/** Express middleware: requires a valid session matching :shopId in the path. */
/**
 * Resolves a group's member shops. Injected so auth does not import the
 * database directly, and so a test can drive it without one.
 */
let groupMembers = async () => [];
export function setGroupMemberLookup(fn) { groupMembers = fn; }

export function requireShopSession(req, res, next) {
  const session = readSession(parseCookies(req.headers.cookie)[COOKIE]);
  const deny = () => res.redirect(302, `/admin/${encodeURIComponent(req.params.shopId)}/login`);
  if (!session) return deny();

  if (session.groupId) {
    // Membership is checked live, so a branch removed from a group stops being
    // reachable on the next request rather than when the cookie expires.
    return groupMembers(session.groupId)
      .then((ids) => {
        if (!ids.includes(req.params.shopId)) return deny();
        req.shopId = req.params.shopId;
        req.actor = session.groupName ? `${session.groupName} (head office)` : 'Head office';
        req.tokenId = null;
        req.role = 'owner';
        req.groupId = session.groupId;
        next();
      })
      .catch(next);
  }

  if (session.shopId !== req.params.shopId) return deny();
  req.shopId = session.shopId;
  req.actor = session.label ?? 'Owner';
  req.tokenId = session.tokenId ?? null;
  req.role = session.role ?? 'owner';
  next();
}

/** Guards the group view itself. */
export function requireGroupSession(req, res, next) {
  const session = readSession(parseCookies(req.headers.cookie)[COOKIE]);
  if (!session?.groupId || session.groupId !== req.params.groupId) {
    return res.redirect(302, '/group/login');
  }
  req.groupId = session.groupId;
  req.groupName = session.groupName ?? null;
  next();
}

/**
 * Everything except the counter lookup. A till assistant needs to check a
 * receipt for a return; that must not also let them rewrite the branding,
 * revoke the owner's access or erase the shop.
 */
export function requireOwner(req, res, next) {
  if (req.role !== 'owner') {
    return res.status(403).send(
      '<!doctype html><meta charset="utf-8"><title>Not allowed</title>'
      + '<body style="font-family:system-ui;padding:40px;max-width:420px;margin:0 auto">'
      + '<h1 style="font-size:19px">Not allowed</h1>'
      + '<p style="color:#6b8296;font-size:14px">This sign-in can look receipts up for returns, '
      + 'but cannot change the shop. Ask the owner if you need more.</p>'
      + `<p><a href="/admin/${encodeURIComponent(req.shopId)}/lookup">Back to lookup</a></p>`,
    );
  }
  next();
}

export { COOKIE };
