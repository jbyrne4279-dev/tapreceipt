import { readFileSync } from 'node:fs';
import express from 'express';
import compression from 'compression';
import { providers, BadPayload, validateNormalised, validateRefund } from './providers/index.js';
import {
  getProviderConfig,
  resolveTillId,
  noteUnmappedDevice,
  getCard,
  detectCollision,
  markDelivered,
  shopBySubdomain,
  insertReceipt,
  claimLatestForTill,
  getReceipt,
  getShopName,
  getBrandingCached,
  getLogo,
  markRefunded,
  getClaimWindowSeconds,
  noteClaimBlock,
} from './db.js';
import { checkClaim, recordMiss, recordHit } from './claimguard.js';
import { rateLimit } from './ratelimit.js';
import { receiptPage, messagePage, RECEIPT_SCRIPT, RECEIPT_SCRIPT_URL } from './views.js';
import { adminRouter } from './admin.js';
import { shopFromHost } from './hosts.js';
import { rememberClaim, lastClaim } from './lastclaim.js';
import { setGroupMemberLookup } from './auth.js';
import { groupShopIds } from './db.js';
import { signupRouter } from './signup.js';

const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const CARD_ID_RE = /^[A-Za-z0-9_-]{8,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

setGroupMemberLookup(groupShopIds);

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // The receipt page is ~16KB of markup, CSS and the save-as-image script, and
  // it is opened on a phone that has just been held against a card — often
  // indoors on one bar of signal. Compressed it is under 5KB, which is the
  // difference between appearing at once and visibly loading.
  app.use(compression());

  // Railway (and most PaaS) terminate TLS at a proxy, so without this every
  // request would appear to come from one address and the per-IP guards would
  // punish real customers. Trust exactly one hop by default: trusting the whole
  // chain would let a client forge X-Forwarded-For and dodge those same guards.
  const hops = Number.parseInt(process.env.TRUST_PROXY ?? '1', 10);
  app.set('trust proxy', Number.isFinite(hops) ? hops : 1);

  // Keep the raw bytes: signatures are computed over them, not the parsed JSON.
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // Public: shop logos appear on customer receipts. Raster only (see branding.js),
  // so nothing served here can execute in our origin.
  // Served from the root so it can cover /receipt/ and /logo/ alike.
  const SW_SOURCE = readFileSync(new URL('./receipt-sw.js', import.meta.url), 'utf8');
  // The receipt's save-and-share script. The filename carries a hash of the
  // contents, so it is safe to cache for a year: a change ships under a new
  // name and reaches every phone on the next tap.
  app.get(RECEIPT_SCRIPT_URL, (_req, res) => {
    res
      .type('application/javascript')
      .set('Cache-Control', 'public, max-age=31536000, immutable')
      .send(RECEIPT_SCRIPT);
  });

  app.get('/sw.js', (_req, res) => {
    res
      .type('application/javascript')
      .set('Cache-Control', 'public, max-age=3600')
      .send(SW_SOURCE);
  });

  // Demo artwork, served from our own origin. A promotion normally points at
  // the supplier's own image, but a demo that depends on a third-party host
  // is one DNS hiccup away from a broken picture in front of a retailer.
  app.use('/img', express.static(new URL('../public/img', import.meta.url).pathname, {
    maxAge: '7d', immutable: false, fallthrough: false, index: false, dotfiles: 'deny',
  }));

  app.get('/logo/:shopId', async (req, res, next) => {
    try {
      if (!ID_RE.test(req.params.shopId)) return res.status(404).end();
      const logo = await getLogo(req.params.shopId);
      if (!logo) return res.status(404).end();

      if (req.headers['if-none-match'] === logo.etag) return res.status(304).end();
      res
        .set({
          'Content-Type': logo.contentType,
          'Cache-Control': 'public, max-age=86400',
          ETag: logo.etag,
          'X-Content-Type-Options': 'nosniff',
        })
        .send(logo.buffer);
    } catch (e) {
      next(e);
    }
  });

  app.use('/admin', adminRouter());
  app.use('/', signupRouter());

  // Payment system -> TapReceipt. One endpoint shape for every provider.
  app.post('/webhook/:provider/:shopId', async (req, res, next) => {
    const { provider, shopId } = req.params;
    try {
      const adapter = providers[provider];
      if (!adapter || !ID_RE.test(shopId)) {
        return res.status(404).json({ error: 'unknown provider or shop' });
      }

      const cfg = await getProviderConfig(shopId, provider);
      if (!cfg) return res.status(404).json({ error: 'provider not configured for this shop' });

      const ok = adapter.verify({
        rawBody: req.rawBody ?? Buffer.alloc(0),
        body: req.body,
        headers: req.headers,
        secret: cfg.signingSecret,
        config: cfg.config,
      });
      if (!ok) return res.status(401).json({ error: 'invalid signature' });

      const parsed = adapter.parse({ body: req.body, headers: req.headers, config: cfg.config });

      // Acknowledge events we deliberately don't act on, so they aren't retried.
      if (parsed.kind === 'ignore') return ack(res, adapter, { ok: true, ignored: true });

      if (parsed.kind === 'refund') {
        const rf = validateRefund(parsed);
        // A refund for a payment we never saw is acknowledged, not an error:
        // the shop may have installed TapReceipt after that sale.
        const found = await markRefunded(provider, rf.originalTxnId, rf.amountPence);
        return ack(res, adapter, { ok: true, refunded: found });
      }

      const n = validateNormalised(parsed);

      const tillId = parsed.tillRefIsTillId
        ? n.tillRef
        : await resolveTillId(shopId, provider, n.tillRef);

      if (!tillId) {
        // Verified but not yet mapped: remember the device so setup can finish.
        await noteUnmappedDevice(shopId, provider, n.tillRef);
        return ack(res, adapter, {
          ok: true,
          stored: false,
          reason: 'till_not_mapped',
          deviceRef: n.tillRef,
        });
      }

      const { receipt, duplicate } = await insertReceipt({
        shopId,
        tillId,
        provider,
        deviceRef: parsed.tillRefIsTillId ? null : n.tillRef,
        payment: n.payment ?? null,
        providerTxnId: n.providerTxnId,
        amountPence: n.amountPence,
        currency: n.currency,
        items: n.items,
      });

      // Two terminals filing unclaimed receipts on one till inside the claim
      // window means shoppers are about to get each other's receipts. Record it
      // for the dashboard; never fail the webhook over it, or the provider will
      // retry a payment we have already stored.
      if (!duplicate) {
        try {
          await detectCollision(shopId, tillId, parsed.tillRefIsTillId ? null : n.tillRef,
            await getClaimWindowSeconds(shopId));
        } catch (e) {
          console.error('collision check failed', e);
        }
      }

      return ack(res, adapter, { ok: true, duplicate, id: receipt?.id }, duplicate ? 200 : 201);
    } catch (e) {
      if (e instanceof BadPayload) return res.status(400).json({ error: e.message });
      next(e);
    }
  });

  // The URL encoded on each NFC card. Customer taps -> lands here.
  // This URL is public by design, so it carries both a blunt rate limit and a
  // guard that backs off sources which keep missing (see claimguard.js).
  const tapHandler = 
    async (req, res, next) => {
      try {
        const { shopId, cardId } = req.params;

        // On a shop subdomain, the host must agree with the path. Serving one
        // shop's card from another's hostname would show a customer the wrong
        // shop's name in the banner and then open a different shop's receipt.
        const hostShop = shopFromHost(req.get('host'));
        if (hostShop) {
          const owner = await shopBySubdomain(hostShop);
          if (owner && owner !== shopId) {
            return res.status(404).send(messagePage('Not found', 'This card is not recognised.'));
          }
        }
        let { tillId } = req.params;
        if (!ID_RE.test(shopId) || !ID_RE.test(tillId)) {
          return res.status(404).send(messagePage('Not found', 'This card is not recognised.'));
        }

        // Newer cards carry their own id. An id that was issued for a different
        // till, or that has been replaced, is refused rather than quietly
        // serving whatever is waiting at the till named in the URL.
        if (cardId !== undefined) {
          const card = CARD_ID_RE.test(cardId) ? await getCard(shopId, cardId) : null;
          if (!card || card.till_id !== tillId) {
            return res.status(404).set('Cache-Control', 'no-store').send(
              messagePage('Not found', 'This card is not recognised.'),
            );
          }
          if (card.revoked_at) {
            return res.status(410).set('Cache-Control', 'no-store').send(
              messagePage(
                'This card has been replaced',
                'It is no longer in use at this till. Please ask the cashier for the current card.',
              ),
            );
          }
          tillId = card.till_id;
        }

        const gate = checkClaim(req.ip, shopId, tillId);
        if (gate.blocked) {
          return res
            .status(429)
            .set({ 'Cache-Control': 'no-store', 'Retry-After': String(gate.retryAfterSeconds) })
            .send(
              messagePage(
                'Please wait a moment',
                'Too many attempts from this connection. Try again shortly, or ask the cashier.',
              ),
            );
        }

        const windowSeconds = await getClaimWindowSeconds(shopId);
        const receipt = await claimLatestForTill(shopId, tillId, windowSeconds);

        if (!receipt) {
          // Nothing new to claim. If this same phone claimed one here moments
          // ago, hand that back rather than telling it the receipt is gone:
          // the likeliest reason it is asking again is that the first response
          // never arrived. A different phone has no cookie and still gets the
          // refusal below.
          const previous = lastClaim(req, shopId, tillId);
          if (previous) {
            recordHit(req.ip, shopId, tillId);
            return res.set('Cache-Control', 'no-store').redirect(302, `/receipt/${previous}`);
          }
          if (recordMiss(req.ip, shopId, tillId)) await noteClaimBlock(shopId, tillId);
          return res
            .status(404)
            .set('Cache-Control', 'no-store')
            .send(
              messagePage(
                'No recent receipt',
                'We could not find a recent payment at this till. Please ask the cashier.',
              ),
            );
        }

        recordHit(req.ip, shopId, tillId);
        // Set before the redirect, so a response that arrives at all leaves the
        // phone able to return to this receipt.
        rememberClaim(res, shopId, tillId, receipt.id);
        res.set('Cache-Control', 'no-store').redirect(302, `/receipt/${receipt.id}`);
      } catch (e) {
        next(e);
      }
    };

  // Generous: a whole shop can sit behind one NAT address on the shop WiFi.
  const tapLimit = rateLimit({ windowMs: 60_000, max: 40, key: (req) => `tap:${req.ip}` });
  // The two-segment form is what cards encoded before card ids carry.
  app.get('/r/:shopId/:tillId', tapLimit, tapHandler);
  app.get('/r/:shopId/:tillId/:cardId', tapLimit, tapHandler);

  // Permanent, unguessable receipt URL (valid for 30 days).
  app.get('/receipt/:id', async (req, res, next) => {
    try {
      if (!UUID_RE.test(req.params.id)) {
        return res.status(404).send(messagePage('Not found', 'Receipt not found.'));
      }
      let { receipt, expired } = await getReceipt(req.params.id);
      if (!receipt) return res.status(404).send(messagePage('Not found', 'Receipt not found.'));
      if (expired) {
        return res.status(410).send(messagePage('Receipt expired', 'Receipts are kept for 30 days.'));
      }
      const [shopName, stored, logo] = await Promise.all([
        getShopName(receipt.shopId),
        getBrandingCached(receipt.shopId),
        getLogo(receipt.shopId),
      ]);
      // An uploaded logo wins over a typed URL, and is served from our origin.
      const branding = logo
        ? { ...stored, logoUrl: `/logo/${receipt.shopId}?v=${logo.etag}` }
        : stored;
      // Confirms the claim actually landed. Until this, the claim is
      // provisional and the receipt can be re-claimed by another tap.
      await markDelivered(receipt.id);
      res
        .set('Cache-Control', 'private, max-age=300')
        .send(receiptPage(receipt, shopName, branding));
    } catch (e) {
      next(e);
    }
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    // An oversized form post (a big logo) arrives here as a 413. Returning the
    // JSON error blob to a browser form looks exactly like a crashed page, so
    // answer in the format the caller asked for.
    const status = Number(err?.status ?? err?.statusCode) || 500;
    const tooLarge = err?.type === 'entity.too.large' || status === 413;

    if (status >= 500) console.error(err);

    const wantsHtml = (req.get('accept') ?? '').includes('text/html');
    const message = tooLarge
      ? 'That file is too large to upload. Logos must be under 256 KB.'
      : 'Something went wrong handling that request.';

    if (wantsHtml) {
      return res.status(tooLarge ? 413 : status).send(
        messagePage(tooLarge ? 'File too large' : 'Something went wrong', message),
      );
    }
    res.status(tooLarge ? 413 : status).json({ error: tooLarge ? 'payload too large' : 'internal error' });
  });

  return app;
}

/** Some providers (Adyen) require a specific literal ack body. */
function ack(res, adapter, json, status = 200) {
  if (adapter.ackBody) return res.status(status).send(adapter.ackBody);
  return res.status(status).json(json);
}
