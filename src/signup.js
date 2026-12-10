import express from 'express';
import { randomBytes } from 'node:crypto';
import { createShop, shopIdExists } from './db.js';
import { hashToken, setSessionCookie } from './auth.js';
import { landingPage, signupPage, signupDonePage, privacyPage, termsPage } from './views-public.js';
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
