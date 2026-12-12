import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadPayload, pickTillRef, normaliseItems, normalisePayment } from './shared.js';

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

    const key = config.tillKey ?? 'till_id';

    // charge.succeeded is the only event that names the Terminal reader. The
    // PaymentIntent used to carry it under `charges`, but Stripe removed that
    // attribute in API version 2022-11-15 and replaced it with `latest_charge`,
    // which is a bare id — and webhook payloads cannot be expanded. So a shop
    // that only sends payment_intent.succeeded has no reader at all and must
    // set the till in metadata.
    if (body?.type === 'charge.succeeded') {
      const ch = body?.data?.object;
      if (!ch?.id) throw new BadPayload('missing data.object.id');
      // Keyed on the PaymentIntent so this and payment_intent.succeeded are the
      // same receipt: whichever Stripe delivers first wins, the other is a
      // duplicate and is dropped.
      const txnId = typeof ch.payment_intent === 'string' ? ch.payment_intent : ch.id;
      return {
        kind: 'payment',
        providerTxnId: txnId,
        tillRef: pickTillRef([
          ch.metadata?.[key],
          ch.metadata?.till_id,
          ch.payment_method_details?.card_present?.reader,
        ]),
        amountPence: ch.amount_captured ?? ch.amount,
        currency: ch.currency,
        items: itemsFromMetadata(ch.metadata),
        payment: paymentFromCharge(ch),
      };
    }

    if (body?.type !== 'payment_intent.succeeded') return { kind: 'ignore' };
    const pi = body?.data?.object;
    if (!pi?.id) throw new BadPayload('missing data.object.id');

    return {
      kind: 'payment',
      providerTxnId: pi.id,
      tillRef: pickTillRef([pi.metadata?.[key], pi.metadata?.till_id]),
      amountPence: pi.amount_received ?? pi.amount,
      currency: pi.currency,
      items: itemsFromMetadata(pi.metadata),
    };
  },
};

/**
 * Reads a basket out of Stripe metadata, across numbered keys if needed.
 *
 * Stripe caps a metadata value at 500 characters, which is about eight lines of
 * a basket — not enough for a weekly shop. A POS can therefore split the JSON
 * across `items`, `items_1`, `items_2` … and this joins them back together
 * before parsing. Up to 50 keys are allowed in total, so a long receipt fits.
 *
 * Stripe itself never sees a basket: a card terminal knows an amount. Lines
 * exist only because the POS chose to attach them, which is why a Stripe-only
 * shop gets total-only receipts.
 */
export function itemsFromMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') return [];
  if (metadata.items === undefined) return [];
  let joined = String(metadata.items ?? '');
  for (let i = 1; i < 50; i++) {
    const part = metadata[`items_${i}`];
    if (part === undefined) break;
    joined += String(part);
  }
  return normaliseItems(joined);
}

/**
 * Pulls the receipt fields out of a Terminal charge.
 *
 * Stripe exposes these on card_present.receipt precisely because card
 * networks require them in print; the names are EMV tags rather than anything
 * Stripe invented, so the same shape maps onto other providers.
 */
export function paymentFromCharge(ch) {
  const cp = ch?.payment_method_details?.card_present;
  if (!cp) return null;
  const r = cp.receipt ?? {};
  return normalisePayment({
    brand: cp.brand,
    funding: cp.funding,
    last4: cp.last4,
    entry: cp.read_method === 'contactless_emv' || cp.read_method === 'contactless_magstripe_mode'
      ? 'contactless'
      : cp.read_method === 'chip' ? 'chip'
      : cp.read_method,
    aid: r.dedicated_file_name,
    application: r.application_preferred_name,
    accountType: r.account_type,
    authCode: r.authorization_code,
    terminalId: cp.reader,
    reference: typeof ch.payment_intent === 'string' ? ch.payment_intent : ch.id,
  });
}
