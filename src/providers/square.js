import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadPayload, pickTillRef, normaliseItems } from './shared.js';

/**
 * Square (incl. Square Terminal).
 * Signature: base64 HMAC-SHA256 over (notificationUrl + rawBody), in that order,
 * in `x-square-hmacsha256-signature`. The URL must match the subscription exactly.
 * Docs: https://developer.squareup.com/docs/webhooks/step3validate
 */
export const square = {
  label: 'Square / Square Terminal',
  secretLabel: 'Signature key from Square Dashboard → Webhooks subscription',
  // notificationUrl is part of the signed material, so it must be stored per shop.
  defaultConfig: { notificationUrl: null, tillSource: 'device' },
  requiredConfig: ['notificationUrl'],

  verify({ rawBody, headers, secret, config = {} }) {
    const given = headers['x-square-hmacsha256-signature'];
    const url = config.notificationUrl;
    if (!given || !secret || !url) return false;
    const expected = createHmac('sha256', secret)
      .update(Buffer.concat([Buffer.from(url, 'utf8'), rawBody]))
      .digest();
    let got;
    try {
      got = Buffer.from(String(given), 'base64');
    } catch {
      return false;
    }
    return got.length === expected.length && timingSafeEqual(got, expected);
  },

  parse({ body }) {
    const type = body?.type;

    if (type === 'refund.created' || type === 'refund.updated') {
      const rf = body?.data?.object?.refund;
      if (rf?.status !== 'COMPLETED') return { kind: 'ignore' };
      if (!rf?.payment_id) throw new BadPayload('refund missing payment_id');
      return { kind: 'refund', originalTxnId: rf.payment_id, amountPence: rf.amount_money?.amount };
    }

    if (type !== 'payment.updated' && type !== 'payment.created') return { kind: 'ignore' };
    const p = body?.data?.object?.payment;
    if (!p?.id) throw new BadPayload('missing data.object.payment.id');
    if (p.status !== 'COMPLETED') return { kind: 'ignore' };

    return {
      kind: 'payment',
      providerTxnId: p.id,
      tillRef: pickTillRef([p.device_details?.device_id, p.location_id]),
      amountPence: p.amount_money?.amount,
      currency: p.amount_money?.currency,
      items: normaliseItems(null), // line items live on the Order, not the payment
    };
  },
};
