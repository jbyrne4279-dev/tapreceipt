import express from 'express';
import {
  getShop,
  getShopStats,
  listTills,
  listUnmappedDevices,
  listShopProviders,
  listRecentReceipts,
  addTillMapping,
} from './db.js';
import {
  hashToken,
  constantTimeEqual,
  setSessionCookie,
  clearSessionCookie,
  requireShopSession,
} from './auth.js';
import { loginPage, dashboardPage } from './views-admin.js';

const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;

export function adminRouter() {
  const r = express.Router();
  r.use(express.urlencoded({ extended: false, limit: '16kb' }));

  const baseUrl = () => (process.env.PUBLIC_BASE_URL ?? '').replace(/\/$/, '');

  r.get('/:shopId/login', (req, res) => {
    if (!ID_RE.test(req.params.shopId)) return res.status(404).send('Not found');
    res.send(loginPage(req.params.shopId));
  });

  r.post('/:shopId/login', async (req, res, next) => {
    try {
      const { shopId } = req.params;
      if (!ID_RE.test(shopId)) return res.status(404).send('Not found');
      const shop = await getShop(shopId);
      const token = String(req.body?.token ?? '');

      // Same response whether the shop is missing, has no token set, or the
      // token is wrong — otherwise this endpoint enumerates valid shop ids.
      if (!shop?.adminTokenHash || !constantTimeEqual(hashToken(token), shop.adminTokenHash)) {
        return res.status(401).send(loginPage(shopId, 'That access token was not recognised.'));
      }
      setSessionCookie(res, shopId);
      res.redirect(302, `/admin/${encodeURIComponent(shopId)}`);
    } catch (e) {
      next(e);
    }
  });

  r.get('/:shopId/logout', (req, res) => {
    clearSessionCookie(res);
    res.redirect(302, `/admin/${encodeURIComponent(req.params.shopId)}/login`);
  });

  r.get('/:shopId', requireShopSession, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      if (!shop) return res.status(404).send('Not found');
      const [stats, tills, unmapped, providers, receipts] = await Promise.all([
        getShopStats(req.shopId),
        listTills(req.shopId),
        listUnmappedDevices(req.shopId),
        listShopProviders(req.shopId),
        listRecentReceipts(req.shopId, 25),
      ]);
      res.set('Cache-Control', 'no-store').send(
        dashboardPage({
          shop,
          stats,
          tills,
          unmapped,
          providers,
          receipts,
          baseUrl: baseUrl(),
          notice: req.query.mapped ? `Mapped to ${req.query.mapped}.` : null,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/map', requireShopSession, async (req, res, next) => {
    try {
      const { provider, deviceRef, tillId } = req.body ?? {};
      if (!provider || !deviceRef || !ID_RE.test(String(tillId ?? ''))) {
        return res.status(400).send('Invalid till id.');
      }
      await addTillMapping(req.shopId, String(provider), String(deviceRef), String(tillId));
      res.redirect(
        302,
        `/admin/${encodeURIComponent(req.shopId)}?mapped=${encodeURIComponent(tillId)}`,
      );
    } catch (e) {
      next(e);
    }
  });

  return r;
}
