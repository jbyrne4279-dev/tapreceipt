import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Adapters turn a provider's webhook payload into TapReceipt's normalised shape:
 *   { providerTxnId, tillId, amountPence, currency, items: [{name, qty, unitPence}] }
 *
 * Only the `generic` adapter is implemented. It defines the contract any POS/payment
 * system (or a small forwarding function in front of SumUp, Square, Stripe, Adyen)
 * can POST to. Provider-specific adapters should be written against each provider's
 * real webhook docs rather than guessed — add them here as `adapters.<name>`.
 */
export const adapters = {
  generic(body) {
    const { transactionId, tillId, amountPence, currency = 'GBP', items = [] } = body ?? {};
    if (!transactionId || typeof transactionId !== 'string') throw new BadPayload('transactionId required');
    if (!tillId || typeof tillId !== 'string') throw new BadPayload('tillId required');
    if (!Number.isInteger(amountPence) || amountPence < 0) throw new BadPayload('amountPence must be a non-negative integer');
    if (!Array.isArray(items)) throw new BadPayload('items must be an array');
    const cleanItems = items.slice(0, 200).map((i) => {
      if (!i || typeof i.name !== 'string' || !Number.isInteger(i.unitPence) || !Number.isInteger(i.qty ?? 1)) {
        throw new BadPayload('each item needs name, integer unitPence and integer qty');
      }
      return { name: i.name.slice(0, 120), qty: i.qty ?? 1, unitPence: i.unitPence };
    });
    return {
      providerTxnId: transactionId.slice(0, 120),
      tillId: tillId.slice(0, 60),
      amountPence,
      currency: String(currency).slice(0, 3).toUpperCase(),
      items: cleanItems,
    };
  },
};

export class BadPayload extends Error {}

/** HMAC-SHA256 of the raw request body, hex, compared in constant time. */
export function verifySignature(rawBody, secret, header) {
  if (!header || !secret) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  let given;
  try {
    given = Buffer.from(String(header).replace(/^sha256=/, ''), 'hex');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}
