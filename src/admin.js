import express from 'express';
import {
  getShop,
  getShopStats,
  listTills,
  terminalsForTill,
  issueCard,
  listCards,
  getLiveCard,
  revokeCard,
  listCollisions,
  recentItemCoverage,
  setSubdomain,
  listUnmappedDevices,
  listShopProviders,
  listRecentReceipts,
  listClaimBlocks,
  getReceipt,
  getBranding,
  setBranding,
  listStyles,
  getStyle,
  saveStyle,
  deleteStyle,
  findReceiptsByCode,
  eraseShop,
  hoursSinceLastReceipt,
  dailyReceiptCounts,
  findToken,
  touchToken,
  createToken,
  listTokens,
  revokeToken,
  audit,
  listAudit,
  createRecovery,
  useRecovery,
  findShopByEmail,
  getSubscription,
  setLogo,
  deleteLogo,
  getLogo,
  addTillMapping,
  listTillMappings,
  removeTillMapping,
  upsertShopProvider,
  setProviderEnabled,
  removeShopProvider,
  getClaimWindowSeconds,
  insertReceipt,
  setClaimWindowSeconds,
} from './db.js';
import { providers, listProviders } from './providers/index.js';
import {
  connectionsPage,
  cardsPage,
  mapConfirmPage,
  lookupPage,
  demoTillPage,
  DEMO_BASKETS,
  settingsPage,
  receiptsListPage,
  receiptDetailPage,
  brandingPage,
  teamPage,
  recoverPage,
} from './views-manage.js';
import { receiptPage } from './views.js';
import {
  parseBranding,
  parseLogoUpload,
  parseBrandingForPreview,
  previewLogoDataUrl,
  InvalidBranding,
  activeStyleId,
} from './branding.js';
import { subscriptionState, subscriptionNotice } from './billing.js';
import { createHash, randomBytes } from 'node:crypto';
import { sendEmail, emailConfigured } from './email.js';
import { rateLimit } from './ratelimit.js';
import {
  hashToken,
  constantTimeEqual,
  setSessionCookie,
  clearSessionCookie,
  requireShopSession,
  requireOwner,
} from './auth.js';
import { hostForShop, cleanSubdomain, InvalidSubdomain, rootDomain } from './hosts.js';
import { loginPage, dashboardPage } from './views-admin.js';

const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function adminRouter() {
  const r = express.Router();
  // A dropped logo arrives base64-encoded in the form body; 256KB of image is
  // ~350KB encoded, so the limit has to clear that with room for the text fields.
  r.use(express.urlencoded({ extended: false, limit: '600kb' }));

  /**
   * Absolute base URL for anything that leaves this page — QR codes, card URLs,
   * webhook URLs to paste into a provider.
   *
   * PUBLIC_BASE_URL wins when set, but it must not be required: unset, this used
   * to yield a relative "/receipt/..." which a phone camera reads as plain text
   * rather than a link, so the missed-tap QR silently did nothing. Falling back
   * to the request's own host means these are always absolute. `trust proxy` is
   * on, so req.protocol reflects X-Forwarded-Proto behind Railway.
   */
  const baseUrl = (req) => {
    const configured = (process.env.PUBLIC_BASE_URL ?? '').trim().replace(/\/$/, '');
    if (configured) return configured;
    if (req?.get?.('host')) return `${req.protocol}://${req.get('host')}`;
    return '';
  };

  /**
   * The base URL for a shop's customer-facing links.
   *
   * Only the card and QR URLs move to the shop's own subdomain. Webhook URLs
   * and dashboard links stay on the service host: a provider's webhook
   * configuration should not break because a shop renamed itself.
   */
  const shopBaseUrl = (req, shop) => {
    const service = baseUrl(req);
    const host = hostForShop(shop, null);
    if (!host) return service;
    const protocol = service.startsWith('http://') ? 'http' : 'https';
    return `${protocol}://${host}`;
  };

  /**
   * Blocks configuration changes when a subscription has lapsed. Reading, and
   * receipts themselves, are never gated — see billing.js for why.
   */
  const requireActive = async (req, res, next) => {
    try {
      const { canConfigure } = subscriptionState(await getSubscription(req.shopId));
      if (!canConfigure) {
        return res.status(402).send(
          'Your subscription has lapsed, so settings are locked. Customer receipts are unaffected.',
        );
      }
      next();
    } catch (e) {
      next(e);
    }
  };


  r.get('/:shopId/login', (req, res) => {
    if (!ID_RE.test(req.params.shopId)) return res.status(404).send('Not found');
    res.send(loginPage(req.params.shopId));
  });

  r.post('/:shopId/login', async (req, res, next) => {
    try {
      const { shopId } = req.params;
      if (!ID_RE.test(shopId)) return res.status(404).send('Not found');
      const token = String(req.body?.token ?? '');
      const match = token ? await findToken(shopId, hashToken(token)) : null;

      // Same response whether the shop is missing, the token is revoked, or it
      // is simply wrong — otherwise this endpoint enumerates valid shop ids.
      if (!match) {
        return res.status(401).send(loginPage(shopId, 'That access token was not recognised.'));
      }
      await touchToken(match.id);
      setSessionCookie(res, shopId, { tokenId: match.id, label: match.label, role: match.role });
      // A staff sign-in lands on the only page it can open. Sending everyone to
      // the dashboard meant a till assistant's first sight of the product was
      // "Not allowed".
      if (match.role === 'staff') {
        return res.redirect(302, `/admin/${encodeURIComponent(shopId)}/lookup`);
      }
      await audit(shopId, match.label, 'signed in');
      res.redirect(302, `/admin/${encodeURIComponent(shopId)}`);
    } catch (e) {
      next(e);
    }
  });

  /* ---------------------------------------------------------- recovery --- */

  r.get('/:shopId/recover', (req, res) => {
    if (!ID_RE.test(req.params.shopId)) return res.status(404).send('Not found');
    res.send(recoverPage({ shopId: req.params.shopId, emailConfigured: emailConfigured() }));
  });

  r.post('/:shopId/recover', rateLimit({ windowMs: 60 * 60 * 1000, max: 5 }), async (req, res, next) => {
    try {
      const { shopId } = req.params;
      if (!ID_RE.test(shopId)) return res.status(404).send('Not found');
      const email = String(req.body?.email ?? '').trim().toLowerCase();

      const owner = email ? await findShopByEmail(email) : null;
      if (owner === shopId) {
        const token = randomBytes(24).toString('base64url');
        await createRecovery(
          shopId,
          hashToken(token),
          new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        );
        const link = `${baseUrl(req)}/admin/${encodeURIComponent(shopId)}/recover/${token}`;
        await sendEmail({
          to: email,
          subject: 'Get back into your TapReceipt dashboard',
          text: `Open this link within the hour to issue yourself a new access token:\n\n${link}\n\nIf you did not ask for this, ignore it — nothing has changed.`,
        });
      }

      // Identical response either way: this must not reveal which email
      // belongs to which shop.
      res.send(
        recoverPage({
          shopId,
          emailConfigured: emailConfigured(),
          sent: true,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.get('/:shopId/recover/:token', async (req, res, next) => {
    try {
      const found = await useRecovery(hashToken(req.params.token));
      if (!found || found.shopId !== req.params.shopId) {
        return res.status(400).send(
          recoverPage({ shopId: req.params.shopId, emailConfigured: emailConfigured(),
            error: 'That link has expired or has already been used.' }),
        );
      }
      const token = randomBytes(24).toString('base64url');
      await createToken(found.shopId, 'Recovered access', hashToken(token));
      await audit(found.shopId, 'recovery', 'issued new access by email');
      res.send(
        recoverPage({ shopId: found.shopId, emailConfigured: emailConfigured(), issued: token }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.get('/:shopId/logout', (req, res) => {
    clearSessionCookie(res);
    res.redirect(302, `/admin/${encodeURIComponent(req.params.shopId)}/login`);
  });

  r.get('/:shopId', requireShopSession, requireOwner, async (req, res, next) => {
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
      const collisions = await listCollisions(req.shopId);
      // Same source as the NFC cards page, so the two can't show different URLs.
      for (const t of tills) await issueCard(req.shopId, t);
      const cards = await listCards(req.shopId);
      const coverage = await recentItemCoverage(req.shopId);
      const quietHours = await hoursSinceLastReceipt(req.shopId);
      const daily = await dailyReceiptCounts(req.shopId, 14);
      const billing = subscriptionNotice(subscriptionState(await getSubscription(req.shopId)));
      res.set('Cache-Control', 'no-store').send(
        dashboardPage({
          shop,
          stats,
          collisions,
          cards,
          coverage,
          tills,
          unmapped,
          providers,
          receipts,
          blocks,
          quietHours,
          billing,
          daily,
          baseUrl: shopBaseUrl(req, shop),
          notice: req.query.mapped ? `Mapped to ${req.query.mapped}.` : null,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/map', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      const { provider, deviceRef, tillId } = req.body ?? {};
      if (!provider || !deviceRef || !ID_RE.test(String(tillId ?? ''))) {
        return res.status(400).send('Invalid till id.');
      }
      const till = String(tillId);
      const device = String(deviceRef);

      // A second terminal on one till crosses two queues of shoppers. Allowed,
      // because a spare reader is legitimate, but never silently.
      const existing = (await terminalsForTill(req.shopId, till))
        .filter((e) => !(e.provider === String(provider) && e.deviceRef === device));
      if (existing.length && String(req.body?.confirm ?? '') !== 'yes') {
        return res.set('Cache-Control', 'no-store').send(
          mapConfirmPage({
            shopId: req.shopId, provider: String(provider), deviceRef: device,
            tillId: till, existing,
          }),
        );
      }

      await addTillMapping(req.shopId, String(provider), device, till);
      await issueCard(req.shopId, till);
      await audit(req.shopId, req.actor, 'mapped till', {
        provider, deviceRef: device, tillId: till,
        ...(existing.length ? { alongsideExisting: existing.length } : {}),
      });
      res.redirect(
        302,
        `/admin/${encodeURIComponent(req.shopId)}?mapped=${encodeURIComponent(tillId)}`,
      );
    } catch (e) {
      next(e);
    }
  });

  /* ------------------------------------------------------ team access --- */

  r.get('/:shopId/team', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      const [shop, tokens, log] = await Promise.all([
        getShop(req.shopId), listTokens(req.shopId), listAudit(req.shopId, 50),
      ]);
      res.set('Cache-Control', 'no-store').send(
        teamPage({
          shop, tokens, log, actor: req.actor,
          issued: typeof req.query.issued === 'string' ? req.query.issued : null,
          issuedLabel: typeof req.query.label === 'string' ? req.query.label : null,
          error: typeof req.query.err === 'string' ? req.query.err : null,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/team', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      const label = String(req.body?.label ?? '').trim().slice(0, 40);
      if (!label) return res.status(400).send('Give this person a name.');
      const token = randomBytes(24).toString('base64url');
      await createToken(req.shopId, label, hashToken(token),
        req.body?.role === 'owner' ? 'owner' : 'staff');
      await audit(req.shopId, req.actor, 'added access', { label });
      // Shown once on the next page; only the hash is stored.
      res.redirect(
        302,
        `/admin/${encodeURIComponent(req.shopId)}/team?issued=${encodeURIComponent(token)}&label=${encodeURIComponent(label)}`,
      );
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/team/:id/revoke', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      const result = await revokeToken(req.shopId, req.params.id);
      if (!result.ok) {
        const msg = result.reason === 'last_token'
          ? 'That is the only way into this shop, so it cannot be revoked. Add another first.'
          : 'That access has already gone.';
        return res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/team?err=${encodeURIComponent(msg)}`);
      }
      await audit(req.shopId, req.actor, 'revoked access', { id: req.params.id });
      // Revoking your own access ends your session too.
      if (req.tokenId === req.params.id) {
        clearSessionCookie(res);
        return res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/login`);
      }
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/team`);
    } catch (e) {
      next(e);
    }
  });

  /* ---------------------------------------------------------- erasure --- */

  r.post('/:shopId/settings/subdomain', requireShopSession, requireOwner, requireActive,
    async (req, res, next) => {
      try {
        const shop = await getShop(req.shopId);
        const back = `/admin/${encodeURIComponent(req.shopId)}/settings`;
        let wanted;
        try {
          wanted = cleanSubdomain(req.body?.subdomain);
        } catch (e) {
          if (!(e instanceof InvalidSubdomain)) throw e;
          return res.status(400).send(settingsPage({
            shop, claimWindow: await getClaimWindowSeconds(req.shopId),
            rootDomain: rootDomain() || null, error: e.message,
          }));
        }
        const result = await setSubdomain(req.shopId, wanted);
        if (!result.ok) {
          return res.status(409).send(settingsPage({
            shop, claimWindow: await getClaimWindowSeconds(req.shopId),
            rootDomain: rootDomain() || null,
            error: 'Another shop already uses that name. Please choose another.',
          }));
        }
        await audit(req.shopId, req.actor, 'changed web address', { subdomain: wanted });
        res.redirect(302, `${back}?ok=${encodeURIComponent(
          wanted
            ? `Cards now point at ${wanted}.${rootDomain()}. Re-write every card — the old address stops working.`
            : 'Cards now point at the service address.',
        )}`);
      } catch (e) {
        next(e);
      }
    });

  r.post('/:shopId/erase', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      // Typing the id is the guard against a mis-click deleting a live shop.
      if (String(req.body?.confirm ?? '').trim() !== req.shopId) {
        return res.status(400).send('Type the shop id exactly to confirm erasure.');
      }
      await audit(req.shopId, req.actor, 'erased shop');
      const removed = await eraseShop(req.shopId);
      clearSessionCookie(res);
      res.status(200).send(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
         <title>Erased</title>
         <body style="font-family:system-ui;background:#eaf4fb;color:#0a1f3c;padding:14vh 20px;text-align:center">
           <h1 style="font-size:24px">Erased</h1>
           <p style="color:#6b8296">${removed} receipt${removed === 1 ? '' : 's'} and all settings for this shop
           have been deleted. Customer links no longer work.</p>
           <p><a href="/" style="color:#1a6fa8">Back to TapReceipt</a></p>
         </body>`,
      );
    } catch (e) {
      next(e);
    }
  });

  /* --------------------------------------------------------- branding --- */

  // A sample sale, so the preview shows real layout rather than an empty shell.
  const SAMPLE = {
    id: '00000000-0000-4000-8000-000000000000',
    shopId: 'preview',
    tillId: 'till1',
    amountPence: 1297,
    currency: 'GBP',
    items: [
      { name: 'Flat white', qty: 1, unitPence: 320 },
      { name: 'Almond croissant', qty: 2, unitPence: 340 },
      { name: 'Sparkling water', qty: 1, unitPence: 297 },
    ],
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
    claimedAt: null,
    refundedAt: null,
    refundedPence: null,
  };

  const renderBranding = async (req, res, { branding, notice, error, status = 200 }) => {
    const shop = await getShop(req.shopId);
    const logo = await getLogo(req.shopId);
    const styles = await listStyles(req.shopId);
    // The preview must show the stored logo, not the typed URL, since that is
    // what customers will actually get.
    const shown = logo
      ? { ...branding, logoUrl: `/logo/${req.shopId}?v=${logo.etag}` }
      : branding;
    res.status(status).set('Cache-Control', 'no-store').send(
      brandingPage({
        shop,
        branding,
        hasLogo: Boolean(logo),
        logoSrc: shown.logoUrl ?? null,
        styles,
        // Computed from the live branding, so it stops claiming a style the
        // moment any field is edited away from it.
        activeStyle: activeStyleId(branding, styles),
        previewHtml: receiptPage(SAMPLE, shop.name, shown, { preview: true }),
        notice,
        error,
      }),
    );
  };

  /**
   * Renders the preview only. Called on every keystroke (debounced), so it
   * stores nothing and forgives half-typed values.
   */
  r.post('/:shopId/branding/preview', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      const branding = parseBrandingForPreview(req.body);

      // A logo the user just dropped has not been saved yet, so show it from
      // the pending data: URL. Re-sniffed, never stored.
      if (req.body?.logoData) {
        branding.logoUrl = (() => {
          try {
            return previewLogoDataUrl(req.body.logoData);
          } catch {
            return null;
          }
        })();
      } else if (!req.body?.removeLogo) {
        const logo = await getLogo(req.shopId);
        if (logo) branding.logoUrl = `/logo/${req.shopId}?v=${logo.etag}`;
      }

      res
        .set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8' })
        .send(receiptPage(SAMPLE, shop.name, branding, { preview: true }));
    } catch (e) {
      next(e);
    }
  });

  /* ------------------------------------------------------ saved styles --- */

  r.post('/:shopId/branding/styles', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      const name = String(req.body?.styleName ?? '').trim().slice(0, 40);
      if (!name) return res.status(400).send('Give the style a name.');
      const branding = parseBranding(req.body); // strict: a saved style must be valid
      await saveStyle(req.shopId, name, branding);
      await audit(req.shopId, req.actor, 'saved receipt style', { name });
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/branding?ok=1&saved=${encodeURIComponent(name)}`);
    } catch (e) {
      if (e instanceof InvalidBranding) {
        return renderBranding(req, res, { branding: req.body, error: e.message, status: 400 });
      }
      next(e);
    }
  });

  r.post('/:shopId/branding/styles/:id/apply', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      const style = await getStyle(req.shopId, req.params.id);
      if (!style) return res.status(404).send('That style no longer exists.');
      await setBranding(req.shopId, style.branding);
      await audit(req.shopId, req.actor, 'applied receipt style', { name: style.name });
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/branding?ok=1&applied=${encodeURIComponent(style.name)}`);
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/branding/styles/:id/delete', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      const style = await getStyle(req.shopId, req.params.id);
      await deleteStyle(req.shopId, req.params.id);
      if (style) await audit(req.shopId, req.actor, 'deleted receipt style', { name: style.name });
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/branding`);
    } catch (e) {
      next(e);
    }
  });

  r.get('/:shopId/branding', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      const applied = typeof req.query.applied === 'string' ? req.query.applied : null;
      const saved = typeof req.query.saved === 'string' ? req.query.saved : null;
      await renderBranding(req, res, {
        branding: await getBranding(req.shopId),
        notice: applied
          ? `Now using "${applied}".`
          : saved
            ? `Saved as "${saved}".`
            : req.query.ok
              ? 'Saved.'
              : null,
      });
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/branding', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      let branding;
      try {
        branding = parseBranding(req.body);
      } catch (e) {
        if (e instanceof InvalidBranding) {
          // Keep what they typed so nothing is lost correcting one field. A
          // chosen file cannot be carried back into a file input, so say so
          // rather than leaving them to wonder where their logo went.
          const note = req.body?.logoData ? ' Your logo was not saved — choose the file again.' : '';
          return renderBranding(req, res, { branding: req.body, error: e.message + note, status: 400 });
        }
        throw e;
      }
      // Upload and removal are handled after validation so a bad text field
      // doesn't leave a half-applied logo change behind.
      try {
        if (req.body?.removeLogo) {
          await deleteLogo(req.shopId);
        } else if (req.body?.logoData) {
          const up = parseLogoUpload(req.body.logoData);
          if (up) {
            await setLogo(req.shopId, {
              contentType: up.contentType,
              base64: up.base64,
              etag: `"${createHash('sha256').update(up.base64).digest('hex').slice(0, 16)}"`,
            });
          }
        }
      } catch (e) {
        if (e instanceof InvalidBranding) {
          return renderBranding(req, res, {
            branding: req.body,
            error: `${e.message} Choose the file again once it is fixed.`,
            status: 400,
          });
        }
        throw e;
      }

      await setBranding(req.shopId, branding);
      await audit(req.shopId, req.actor, 'changed receipt design');
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/branding?ok=1`);
    } catch (e) {
      next(e);
    }
  });

  /* --------------------------------------------------------- receipts --- */

  r.get('/:shopId/receipts', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 20) : '';
      const receipts = query
        ? await findReceiptsByCode(req.shopId, query)
        : await listRecentReceipts(req.shopId, 100);
      res.set('Cache-Control', 'no-store').send(receiptsListPage({ shop, receipts, query }));
    } catch (e) {
      next(e);
    }
  });

  r.get('/:shopId/receipts/:id', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      if (!UUID_RE.test(req.params.id)) return res.status(404).send('Receipt not found.');
      const { receipt } = await getReceipt(req.params.id);
      // Scope by shop: a valid session must not reach another shop's receipt,
      // even with a correct id.
      if (!receipt || receipt.shopId !== req.shopId) return res.status(404).send('Receipt not found.');
      const shop = await getShop(req.shopId);
      const html = await receiptDetailPage({ shop, receipt, baseUrl: baseUrl(req) });
      res.set('Cache-Control', 'no-store').send(html);
    } catch (e) {
      next(e);
    }
  });

  /* ------------------------------------------------------ connections --- */

  r.get('/:shopId/connections', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      const configured = await listShopProviders(req.shopId);
      res.set('Cache-Control', 'no-store').send(
        connectionsPage({
          shop,
          configured,
          catalogue: listProviders(),
          baseUrl: baseUrl(req),
          notice: req.query.ok ? String(req.query.ok).slice(0, 120) : null,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/connections/:provider', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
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
      if (provider === 'square') config.notificationUrl = `${baseUrl(req)}/webhook/square/${req.shopId}`;

      await upsertShopProvider(req.shopId, provider, secret, config);
      await audit(req.shopId, req.actor, 'connected provider', { provider });
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/connections?ok=${encodeURIComponent(`${adapter.label} connected.`)}`);
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/connections/:provider/toggle', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      const current = (await listShopProviders(req.shopId)).find((p) => p.provider === req.params.provider);
      if (!current) return res.status(404).send('Not connected');
      await setProviderEnabled(req.shopId, req.params.provider, !current.enabled);
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/connections?ok=${encodeURIComponent(current.enabled ? 'Paused.' : 'Resumed.')}`);
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/connections/:provider/remove', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      await removeShopProvider(req.shopId, req.params.provider);
      await audit(req.shopId, req.actor, 'disconnected provider', { provider: req.params.provider });
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/connections?ok=${encodeURIComponent('Disconnected.')}`);
    } catch (e) {
      next(e);
    }
  });

  /* ------------------------------------------------------------ cards --- */

  r.get('/:shopId/cards', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      const [mappings, unmapped] = await Promise.all([
        listTillMappings(req.shopId),
        listUnmappedDevices(req.shopId),
      ]);
      // Every mapped till gets exactly one card. issueCard is a no-op when the
      // till already has a live one, so this is safe to run on every view.
      for (const tillId of [...new Set(mappings.map((m) => m.till_id))]) {
        await issueCard(req.shopId, tillId);
      }
      const cards = await listCards(req.shopId);
      const coverage = await recentItemCoverage(req.shopId);
      const html = await cardsPage({
        shop,
        mappings,
        unmapped,
        cards,
        baseUrl: shopBaseUrl(req, shop),
        notice: req.query.ok ? String(req.query.ok).slice(0, 120) : null,
      });
      res.set('Cache-Control', 'no-store').send(html);
    } catch (e) {
      next(e);
    }
  });

  /* --------------------------------------------------- counter lookup --- */

  // The one page a staff sign-in can reach. Everything below is owner-only.
  r.get('/:shopId/lookup', requireShopSession, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 20) : '';
      const results = query ? await findReceiptsByCode(req.shopId, query) : null;
      if (query) await audit(req.shopId, req.actor, 'looked up receipt', { query });
      res.set('Cache-Control', 'no-store').send(
        lookupPage({ shop, query, results, role: req.role }),
      );
    } catch (e) {
      next(e);
    }
  });

  /* ------------------------------------------------------ demo till --- */

  // 404 rather than 403 for a shop without the flag: a real retailer should
  // never learn this page exists, let alone that it was refused.
  const requireDemoShop = async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      if (!shop?.demoMode) return res.status(404).send('Not found');
      req.demoShop = shop;
      next();
    } catch (e) {
      next(e);
    }
  };

  r.get('/:shopId/demo', requireShopSession, requireOwner, requireDemoShop, async (req, res, next) => {
    try {
      const [tills, cards] = await Promise.all([listTills(req.shopId), listCards(req.shopId)]);
      for (const t of tills) await issueCard(req.shopId, t);
      res.set('Cache-Control', 'no-store').send(demoTillPage({
        shop: req.demoShop,
        tills,
        cards: cards.length ? cards : await listCards(req.shopId),
        windowSeconds: await getClaimWindowSeconds(req.shopId),
        baseUrl: shopBaseUrl(req, req.demoShop),
        lastSale: req.query.at
          ? {
              tillId: String(req.query.till ?? ''),
              amountPence: Number(req.query.amount) || 0,
              at: Number(req.query.at) || Date.now(),
            }
          : null,
      }));
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/demo/sale', requireShopSession, requireOwner, requireDemoShop, async (req, res, next) => {
    try {
      const tillId = String(req.body?.tillId ?? '');
      const basket = DEMO_BASKETS[Number(req.body?.basket)];
      if (!ID_RE.test(tillId) || !basket) return res.status(400).send('Pick a till and a basket.');

      const amountPence = basket.items.reduce((a, i) => a + i.unitPence * i.qty, 0);
      // Stored under its own provider name so a demo sale is never mistaken for
      // a real one when someone looks at the data later.
      const { receipt } = await insertReceipt({
        shopId: req.shopId,
        tillId,
        provider: 'demo',
        deviceRef: null,
        providerTxnId: `demo_${Date.now()}`,
        amountPence,
        currency: 'GBP',
        items: basket.items,
      });
      await audit(req.shopId, req.actor, 'demo sale', { tillId, amountPence, id: receipt?.id });
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/demo`
        + `?till=${encodeURIComponent(tillId)}&amount=${amountPence}&at=${Date.now()}`);
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/cards/replace', requireShopSession, requireOwner, requireActive, async (req, res, next) => {
    try {
      const tillId = String(req.body?.tillId ?? '');
      if (!ID_RE.test(tillId)) return res.status(400).send('Invalid till id.');
      const current = await getLiveCard(req.shopId, tillId);
      if (current) await revokeCard(req.shopId, current.card_id);
      const { card } = await issueCard(req.shopId, tillId);
      await audit(req.shopId, req.actor, 'replaced card', {
        tillId, revoked: current?.card_id ?? null, issued: card?.card_id ?? null,
      });
      res.redirect(302, `/admin/${encodeURIComponent(req.shopId)}/cards?ok=${encodeURIComponent(
        `New card issued for ${tillId}. Encode it with the URL below — the old card stops working now.`,
      )}`);
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/cards/unmap', requireShopSession, requireOwner, async (req, res, next) => {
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

  r.get('/:shopId/settings', requireShopSession, requireOwner, async (req, res, next) => {
    try {
      const shop = await getShop(req.shopId);
      res.set('Cache-Control', 'no-store').send(
        settingsPage({
          shop,
          claimWindow: await getClaimWindowSeconds(req.shopId),
          rootDomain: rootDomain() || null,
          notice: req.query.ok ? String(req.query.ok).slice(0, 120) : null,
        }),
      );
    } catch (e) {
      next(e);
    }
  });

  r.post('/:shopId/settings', requireShopSession, requireOwner, async (req, res, next) => {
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
