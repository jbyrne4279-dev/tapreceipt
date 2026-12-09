import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadPayload, pickTillRef, normaliseItems } from './shared.js';

/**
 * Stripe (incl. Stripe Terminal).
 * Signature: `Stripe-Signature: t=<unix>,v1=<hex>`; HMAC-SHA256 over `${t}.${rawBody}`.
 * Docs: https://docs.stripe.com/webhooks
 */
export const stripe = {
  label: 'Stripe / Stripe Terminal',
  secretLabel: 'Signing secret (whsec_…) from Stripe Dashboard → Webhooks',
  // Stripe doesn't put a reader id in a stable top-level field, so the till is
  // taken from metadata by default. Set metadata.till_id on the PaymentIntent.
  defaultConfig: { tillSource: 'metadata', tillKey: 'till_id', toleranceSeconds: 300 },

  verify({ rawBody, headers, secret, config = {} }) {
    const header = headers['stripe-signature'];
    if (!header || !secret) return false;
    const parts = Object.fromEntries(
      String(header)
        .split(',')
        .map((p) => p.split('=').map((s) => s.trim()))
        .filter((p) => p.length === 2),
    );
    const t = parts.t;
    const v1 = parts.v1;
    if (!t || !v1) return false;

    const tolerance = Number(config.toleranceSeconds ?? 300);
    if (tolerance > 0 && Math.abs(Date.now() / 1000 - Number(t)) > tolerance) return false;

    const expected = createHmac('sha256', secret)
      .update(Buffer.concat([Buffer.from(`${t}.`), rawBody]))
      .digest();
    let given;
    try {
      given = Buffer.from(v1, 'hex');
    } catch {
      return false;
    }
    return given.length === expected.length && timingSafeEqual(given, expected);
  },

  parse({ body, config = {} }) {
    // A refund points back at the PaymentIntent id we stored for the payment.
    if (body?.type === 'charge.refunded') {
      const ch = body?.data?.object;
      const originalTxnId = typeof ch?.payment_intent === 'string' ? ch.payment_intent : null;
      if (!originalTxnId) throw new BadPayload('refund missing payment_intent');
      return { kind: 'refund', originalTxnId, amountPence: ch.amount_refunded };
    }

    if (body?.type !== 'payment_intent.succeeded') return { kind: 'ignore' };
    const pi = body?.data?.object;
    if (!pi?.id) throw new BadPayload('missing data.object.id');

    const key = config.tillKey ?? 'till_id';
    const tillRef = pickTillRef([
      pi.metadata?.[key],
      pi.metadata?.till_id,
      // Terminal payments expose the reader on the charge, when present.
      pi.charges?.data?.[0]?.payment_method_details?.card_present?.reader,
    ]);

    return {
      kind: 'payment',
      providerTxnId: pi.id,
      tillRef,
      amountPence: pi.amount_received ?? pi.amount,
      currency: pi.currency,
      items: normaliseItems(pi.metadata?.items),
    };
  },
};
