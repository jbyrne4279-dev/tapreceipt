import express from 'express';
import { randomBytes } from 'node:crypto';
import {
  createShop, shopIdExists, findToken, touchToken, audit, findGroupByToken,
  getGroup, groupSummary,
} from './db.js';
import {
  hashToken, setSessionCookie, setGroupSessionCookie, requireGroupSession, clearSessionCookie,
} from './auth.js';
import {
  landingPage, signupPage, signupDonePage, privacyPage, termsPage,
  loginPortalPage, supportPage, recoverStartPage, groupLoginPage,
} from './views-public.js';
import { groupPage } from './views-manage.js';
import { rateLimit } from './ratelimit.js';

/** "Mike's Corner Shop!" -> "mikes-corner-shop" */
function slugify(name) {
  return String(name)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    // Drop apostrophes rather than splitting on them: Mike's -> mikes, not mike-s.
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

async function allocateShopId(name) {
  const base = slugify(name) || 'shop';
  if (!(await shopIdExists(base))) return base;
  // Collisions get a short random suffix rather than a guessable counter.
  for (let i = 0; i < 5; i++) {
    const candidate = `${base}-${randomBytes(2).toString('hex')}`.slice(0, 60);
    if (!(await shopIdExists(candidate))) return candidate;
  }
  return null;
}

export function signupRouter() {
  const r = express.Router();
  r.use(express.urlencoded({ extended: false, limit: '16kb' }));

  // Absolute, with or without PUBLIC_BASE_URL set — see admin.js for why.
  const baseUrl = (req) => {
    const configured = (process.env.PUBLIC_BASE_URL ?? '').trim().replace(/\/$/, '');
    if (configured) return configured;
    if (req?.get?.('host')) return `${req.protocol}://${req.get('host')}`;
    return '';
  };

  r.get('/', (_req, res) => res.send(landingPage()));
  r.get('/signup', (_req, res) => res.send(signupPage()));
  r.get('/privacy', (_req, res) => res.send(privacyPage()));
  r.get('/terms', (_req, res) => res.send(termsPage()));
  r.get('/support', (_req, res) =>
    res.send(supportPage({ supportEmail: (process.env.SUPPORT_EMAIL ?? '').trim() || null })));

  /* ------------------------------------------------- head office --- */

  r.get('/group/login', (_req, res) =>
    res.set('Cache-Control', 'no-store').send(groupLoginPage()));

  r.post(
    '/group/login',
    rateLimit({ windowMs: 15 * 60 * 1000, max: 10 }),
    async (req, res, next) => {
      try {
        const token = String(req.body?.token ?? '');
        const group = token ? await findGroupByToken(hashToken(token)) : null;
        if (!group) {
          return res.status(401).set('Cache-Control', 'no-store')
            .send(groupLoginPage({ error: 'That token was not recognised.' }));
        }
        setGroupSessionCookie(res, group.id, group.name);
        res.redirect(302, `/group/${encodeURIComponent(group.id)}`);
      } catch (e) {
        next(e);
      }
    },
  );

  r.get('/group/:groupId', requireGroupSession, async (req, res, next) => {
    try {
      const group = await getGroup(req.groupId);
      if (!group) return res.redirect(302, '/group/login');
      const rows = await groupSummary(req.groupId);
      res.set('Cache-Control', 'no-store').send(groupPage({ group, rows }));
    } catch (e) {
      next(e);
    }
  });

  r.get('/group/logout', (_req, res) => {
    clearSessionCookie(res);
    res.redirect(302, '/group/login');
  });

  /* ------------------------------------------------ sign-in portal --- */

  const SHOP_ID_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

  r.get('/login', (_req, res) => res.set('Cache-Control', 'no-store').send(loginPortalPage()));

  // Recovery needs a shop id, so ask for one rather than leaving the sign-in
  // page telling people to go and find it themselves.
  r.get('/recover', (req, res) => {
    const shop = String(req.query?.shop ?? '').trim().toLowerCase().slice(0, 60);
    if (!shop) return res.send(recoverStartPage());
    if (!SHOP_ID_RE.test(shop)) {
      return res.status(400).send(recoverStartPage({ error: 'That is not a valid shop id.' }));
    }
    res.redirect(302, `/admin/${encodeURIComponent(shop)}/recover`);
  });

  // Rate limited by IP: unlike the per-shop page, this one can be reached
  // without knowing any shop id, so it is the obvious thing to point a script at.
  r.post(
    '/login',
    rateLimit({ windowMs: 15 * 60 * 1000, max: 10 }),
    async (req, res, next) => {
      try {
        // Capped before it is echoed back into the page: maxlength on the input
        // is a convenience for the browser, not a constraint on the request.
        const shopId = String(req.body?.shopId ?? '').trim().toLowerCase().slice(0, 60);
        const token = String(req.body?.token ?? '');

        // One message for every failure. Distinguishing "no such shop" from
        // "wrong token" would let anyone enumerate the shops on the service.
        const reject = () =>
          res.status(401).set('Cache-Control', 'no-store')
            .send(loginPortalPage({ shopId, error: 'That shop id and token were not recognised.' }));

        if (!SHOP_ID_RE.test(shopId) || !token) return reject();
        const match = await findToken(shopId, hashToken(token));
        if (!match) return reject();

        await touchToken(match.id);
        setSessionCookie(res, shopId, { tokenId: match.id, label: match.label, role: match.role });
        if (match.role === 'staff') {
          return res.redirect(302, `/admin/${encodeURIComponent(shopId)}/lookup`);
        }
        await audit(shopId, match.label, 'signed in');
        res.redirect(302, `/admin/${encodeURIComponent(shopId)}`);
      } catch (e) {
        next(e);
      }
    },
  );

  r.post(
    '/signup',
    rateLimit({ windowMs: 60 * 60 * 1000, max: 5 }),
    async (req, res, next) => {
      try {
        const name = String(req.body?.name ?? '').trim();
        const email = String(req.body?.email ?? '').trim() || null;
        if (!name) return res.status(400).send(signupPage('Please enter a shop name.', { email }));
        if (name.length > 80) {
          return res.status(400).send(signupPage('That name is too long.', { email }));
        }

        const shopId = await allocateShopId(name);
        if (!shopId) {
          return res.status(409).send(signupPage('Could not allocate an id for that name. Try a different one.', { name, email }));
        }

        const token = randomBytes(24).toString('base64url');
        const shop = await createShop({
          shopId,
          name,
          email,
          adminTokenHash: hashToken(token),
          webhookSecret: randomBytes(24).toString('hex'),
        });
        if (!shop) {
          return res.status(409).send(signupPage('That name was just taken. Try another.', { name, email }));
        }

        // Sign them straight in, so the dashboard link on the next page works.
        setSessionCookie(res, shopId);
        res
          .status(201)
          .set('Cache-Control', 'no-store')
          .send(signupDonePage({ shopId, name, token, baseUrl: baseUrl(req) }));
      } catch (e) {
        next(e);
      }
    },
  );

  return r;
}
