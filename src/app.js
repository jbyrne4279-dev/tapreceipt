import express from 'express';
import { adapters, verifySignature, BadPayload } from './providers.js';
import { getShopSecret, insertReceipt, claimLatestForTill, getReceipt } from './db.js';
import { receiptPage, messagePage } from './views.js';

const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // Keep the raw bytes: the HMAC is computed over them, not the parsed JSON.
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // Payment system -> TapReceipt. Called after a successful payment.
  app.post('/webhook/:provider/:shopId', async (req, res, next) => {
    try {
      const { provider, shopId } = req.params;
      const adapter = adapters[provider];
      if (!adapter || !ID_RE.test(shopId)) return res.status(404).json({ error: 'unknown provider or shop' });

      const secret = await getShopSecret(shopId);
      if (!verifySignature(req.rawBody ?? Buffer.alloc(0), secret, req.get('x-tapreceipt-signature'))) {
        return res.status(401).json({ error: 'invalid signature' });
      }

      const n = adapter(req.body);
      const { receipt, duplicate } = await insertReceipt({ ...n, provider, shopId });
      return res.status(duplicate ? 200 : 201).json({ ok: true, duplicate, id: receipt?.id });
    } catch (e) {
      if (e instanceof BadPayload) return res.status(400).json({ error: e.message });
      next(e);
    }
  });

  // The URL encoded on each NFC card. Customer taps -> lands here.
  app.get('/r/:shopId/:tillId', async (req, res, next) => {
    try {
      const { shopId, tillId } = req.params;
      if (!ID_RE.test(shopId) || !ID_RE.test(tillId)) return res.status(404).send(messagePage('Not found', 'This card is not recognised.'));
      const windowSeconds = Number(process.env.CLAIM_WINDOW_SECONDS ?? 120);
      const receipt = await claimLatestForTill(shopId, tillId, windowSeconds);
      if (!receipt) {
        return res
          .status(404)
          .set('Cache-Control', 'no-store')
          .send(messagePage('No recent receipt', 'We could not find a recent payment at this till. Please ask the cashier.'));
      }
      res.set('Cache-Control', 'no-store').redirect(302, `/receipt/${receipt.id}`);
    } catch (e) {
      next(e);
    }
  });

  // Permanent, unguessable receipt URL (valid for 30 days).
  app.get('/receipt/:id', async (req, res, next) => {
    try {
      if (!UUID_RE.test(req.params.id)) return res.status(404).send(messagePage('Not found', 'Receipt not found.'));
      const { receipt, expired } = await getReceipt(req.params.id);
      if (!receipt) return res.status(404).send(messagePage('Not found', 'Receipt not found.'));
      if (expired) return res.status(410).send(messagePage('Receipt expired', 'Receipts are kept for 30 days.'));
      res.set('Cache-Control', 'private, max-age=300').send(receiptPage(receipt));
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
