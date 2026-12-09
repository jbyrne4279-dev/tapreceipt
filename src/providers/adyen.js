import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadPayload, pickTillRef, normaliseItems } from './shared.js';

/**
 * Adyen standard webhooks.
 * The HMAC is NOT over the raw body: it's over eight fields of each
 * NotificationRequestItem, colon-joined, base64, in additionalData.hmacSignature.
 * Docs: https://docs.adyen.com/development-resources/webhooks/secure-webhooks/verify-hmac-signatures
 *
 * The docs state the field order and the colon delimiter but don't spell out
 * escaping; Adyen's own libraries escape backslash and colon inside values,
 * which is what we do here.
 */
const FIELDS = [
  'pspReference',
  'originalReference',
  'merchantAccountCode',
  'merchantReference',
  'value',
  'currency',
  'eventCode',
  'success',
];

const esc = (v) => String(v ?? '').replace(/\\/g, '\\\\').replace(/:/g, '\\:');

export function adyenSignedString(item) {
  const flat = {
    ...item,
    value: item?.amount?.value,
    currency: item?.amount?.currency,
  };
  return FIELDS.map((f) => esc(flat[f])).join(':');
}

export const adyen = {
  label: 'Adyen',
  secretLabel: 'HMAC key from Adyen Customer Area → Webhook → Security',
  defaultConfig: { tillSource: 'terminal' },
  // Adyen wants this exact body back or it retries.
  ackBody: '[accepted]',

  verify({ body, secret }) {
    const items = body?.notificationItems;
    if (!Array.isArray(items) || items.length === 0 || !secret) return false;
    const key = Buffer.from(secret, 'hex');
    // Every item must verify before any of them is processed.
    return items.every((entry) => {
      const item = entry?.NotificationRequestItem;
      const given = item?.additionalData?.hmacSignature;
      if (!item || !given) return false;
      const expected = createHmac('sha256', key).update(adyenSignedString(item), 'utf8').digest();
      let got;
      try {
        got = Buffer.from(String(given), 'base64');
      } catch {
        return false;
      }
      return got.length === expected.length && timingSafeEqual(got, expected);
    });
  },

  parse({ body }) {
    const item = body?.notificationItems?.[0]?.NotificationRequestItem;
    if (!item) throw new BadPayload('missing notificationItems');

    // REFUND carries originalReference: the pspReference of the payment.
    if (item.eventCode === 'REFUND' && String(item.success) === 'true') {
      if (!item.originalReference) throw new BadPayload('refund missing originalReference');
      return {
        kind: 'refund',
        originalTxnId: item.originalReference,
        amountPence: item.amount?.value,
      };
    }

    if (item.eventCode !== 'AUTHORISATION' || String(item.success) !== 'true') {
      return { kind: 'ignore' };
    }
    return {
      kind: 'payment',
      providerTxnId: item.pspReference,
      tillRef: pickTillRef([item.additionalData?.terminalId, item.additionalData?.posEntryMode]),
      amountPence: item.amount?.value,
      currency: item.amount?.currency,
      items: normaliseItems(null),
    };
  },
};
