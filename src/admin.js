import express from 'express';
import {
  getShop,
  getShopStats,
  listTills,
  listUnmappedDevices,
  listShopProviders,
  listRecentReceipts,
  listClaimBlocks,
  addTillMapping,
  listTillMappings,
  removeTillMapping,
  upsertShopProvider,
  setProviderEnabled,
  removeShopProvider,
  getClaimWindowSeconds,
  setClaimWindowSeconds,
} from './db.js';
import { providers, listProviders } from './providers/index.js';
import { connectionsPage, cardsPage, settingsPage } from './views-manage.js';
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
      const [stats, tills, unmapped, providers, receipts, blocks] = await Promise.all([
        getShopStats(req.shopId),
        listTills(req.shopId),
        listUnmappedDevices(req.shopId),
        listShopProviders(req.shopId),
        listRecentReceipts(req.shopId, 25),
        listClaimBlocks(req.shopId),
      ]);
      res.set('Cache-Control', 'no-store').send(
        dashboardPage({
          shop,
          stats,
          tills,
          unmapped,
          providers,
          receipts,
          blocks,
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

  /* ------------------------------------------------------ connections --- */

  r.get('/:shopId/connections', requireShopSession, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      const configured = await listShopProviders(req.shopId);
      res.set('Cache-Control', 'no-store').send(
        connectionsPage({
          shop,
          configured,
          catalogue: listProviders(),
          baseUrl: baseUrl(),
          notice: req.query.ok ? String(req.query.ok).slice(0, 120) : null,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/connections/:provider', requireShopSession, async (req, res, next) => {
    try {
      const { provider } = req.params;
      const adapter = providers[provider];
      if (!adapter) return res.status(404).send('Unknown provider');

      // One field stays a bare string; several are bundled as JSON. Either way
      // this lands in signing_secret, which is never rendered back to the page.
      const fields = adapter.credentials ?? [{ name: 'secret' }];
      const entered = {};
      for (const f of fields) {
        const v = String(req.body?.[`cred_${f.name}`] ?? req.body?.secret ?? '').trim();
        if (!v) return res.status(400).send(`Missing ${f.label ?? f.name}.`);
        entered[f.name] = v;
      }
      const secret = fields.length === 1 ? entered[fields[0].name] : JSON.stringify(entered);

      const config = { ...(adapter.defaultConfig ?? {}) };
      for (const [k, v] of Object.entries(req.body ?? {})) {
        if (k.startsWith('cfg_')) config[k.slice(4)] = String(v);
      }
      if (config.amountFormat && !['decimal', 'minor'].includes(config.amountFormat)) {
        return res.status(400).send('Amount format must be decimal or minor.');
      }
      // Square signs its own notification URL, so it must match ours exactly.
      if (provider === 'square') config.notificationUrl = `${baseUrl()}/webhook/square/${req.shopId}`;

      await upsertShopProvider(req.shopId, provider, secret, config);
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/connections?ok=${encodeURIComponent(`${adapter.label} connected.`)}`);
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/connections/:provider/toggle', requireShopSession, async (req, res, next) => {
    try {
      const current = (await listShopProviders(req.shopId)).find((p) => p.provider === req.params.provider);
      if (!current) return res.status(404).send('Not connected');
      await setProviderEnabled(req.shopId, req.params.provider, !current.enabled);
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/connections?ok=${encodeURIComponent(current.enabled ? 'Paused.' : 'Resumed.')}`);
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/connections/:provider/remove', requireShopSession, async (req, res, next) => {
    try {
      await removeShopProvider(req.shopId, req.params.provider);
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/connections?ok=${encodeURIComponent('Disconnected.')}`);
    } catch (e) {
      next(e);
    }
  });

  /* ------------------------------------------------------------ cards --- */

  r.get('/:shopId/cards', requireShopSession, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      const [mappings, unmapped] = await Promise.all([
        listTillMappings(req.shopId),
        listUnmappedDevices(req.shopId),
      ]);
      const html = await cardsPage({
        shop,
        mappings,
        unmapped,
        baseUrl: baseUrl(),
        notice: req.query.ok ? String(req.query.ok).slice(0, 120) : null,
      });
      res.set('Cache-Control', 'no-store').send(html);
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/cards/unmap', requireShopSession, async (req, res, next) => {
    try {
      const { provider, deviceRef } = req.body ?? {};
      if (!provider || !deviceRef) return res.status(400).send('Missing terminal.');
      await removeTillMapping(req.shopId, String(provider), String(deviceRef));
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/cards?ok=${encodeURIComponent('Unlinked.')}`);
    } catch (e) {
      next(e);
    }
  });

  /* --------------------------------------------------------- settings --- */

  r.get('/:shopId/settings', requireShopSession, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      res.set('Cache-Control', 'no-store').send(
        settingsPage({
          shop,
          claimWindow: await getClaimWindowSeconds(req.shopId),
          notice: req.query.ok ? String(req.query.ok).slice(0, 120) : null,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/settings', requireShopSession, async (req, res, next) => {
    try {
      const n = Number.parseInt(req.body?.claimWindow, 10);
      if (!Number.isFinite(n) || n < 10 || n > 300) {
        return res.status(400).send('Collection window must be between 10 and 300 seconds.');
      }
      await setClaimWindowSeconds(req.shopId, n);
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/settings?ok=${encodeURIComponent('Saved.')}`);
    } catch (e) {
      next(e);
    }
  });

  return r;
}
