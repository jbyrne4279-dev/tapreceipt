import express from 'express';
import { providers, BadPayload, validateNormalised, validateRefund } from './providers/index.js';
import {
  getProviderConfig,
  resolveTillId,
  noteUnmappedDevice,
  insertReceipt,
  claimLatestForTill,
  getReceipt,
  getShopName,
  markRefunded,
} from './db.js';
import { receiptPage, messagePage } from './views.js';
import { adminRouter } from './admin.js';
import { signupRouter } from './signup.js';

const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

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

      const parsed = adapter.parse({ body: req.body, config: cfg.config });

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
        providerTxnId: n.providerTxnId,
        amountPence: n.amountPence,
        currency: n.currency,
        items: n.items,
      });
      return ack(res, adapter, { ok: true, duplicate, id: receipt?.id }, duplicate ? 200 : 201);
    } catch (e) {
      if (e instanceof BadPayload) return res.status(400).json({ error: e.message });
      next(e);
    }
  });

  // The URL encoded on each NFC card. Customer taps -> lands here.
  app.get('/r/:shopId/:tillId', async (req, res, next) => {
    try {
      const { shopId, tillId } = req.params;
      if (!ID_RE.test(shopId) || !ID_RE.test(tillId)) {
        return res.status(404).send(messagePage('Not found', 'This card is not recognised.'));
      }
      const windowSeconds = Number(process.env.CLAIM_WINDOW_SECONDS ?? 120);
      const receipt = await claimLatestForTill(shopId, tillId, windowSeconds);
      if (!receipt) {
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
      res.set('Cache-Control', 'no-store').redirect(302, `/receipt/${receipt.id}`);
    } catch (e) {
      next(e);
    }
  });

  // Permanent, unguessable receipt URL (valid for 30 days).
  app.get('/receipt/:id', async (req, res, next) => {
    try {
      if (!UUID_RE.test(req.params.id)) {
        return res.status(404).send(messagePage('Not found', 'Receipt not found.'));
      }
      const { receipt, expired } = await getReceipt(req.params.id);
      if (!receipt) return res.status(404).send(messagePage('Not found', 'Receipt not found.'));
      if (expired) {
        return res.status(410).send(messagePage('Receipt expired', 'Receipts are kept for 30 days.'));
      }
      const shopName = await getShopName(receipt.shopId);
      res.set('Cache-Control', 'private, max-age=300').send(receiptPage(receipt, shopName));
    } catch (e) {
      next(e);
    }
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}

/** Some providers (Adyen) require a specific literal ack body. */
function ack(res, adapter, json, status = 200) {
  if (adapter.ackBody) return res.status(status).send(adapter.ackBody);
  return res.status(status).json(json);
}
