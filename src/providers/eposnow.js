import { timingSafeEqual } from 'node:crypto';
import { BadPayload, pickTillRef } from './shared.js';

/**
 * Epos Now.
 *
 * Unlike the payment providers, Epos Now does not sign its webhooks: the docs
 * describe no HMAC or signature scheme, and state that a device's access
 * credentials are "not currently used for Webhooks". What it does offer is the
 * reverse direction — Advanced settings let you give Epos Now Basic Auth
 * credentials which it then sends to your endpoint. So that is what we verify.
 *
 * That is a shared bearer credential, not a signature: it proves the sender
 * knows the password, and it is replayable by anyone who captures it. It is
 * only acceptable over TLS, and it is weaker than the HMAC schemes elsewhere
 * in this folder. Treat the credentials accordingly.
 *
 * Docs: https://developer.eposnowhq.com/Docs/Webhooks
 */

/** Keys an Epos Now line item might plausibly use; tolerant by design. */
const NAME_KEYS = ['ProductName', 'Name', 'Description', 'ProductDescription'];
const QTY_KEYS = ['Quantity', 'Qty', 'UnitQuantity'];
const UNIT_KEYS = ['UnitPrice', 'Price', 'SalePrice', 'UnitCost'];

const firstOf = (obj, keys) => {
  for (const k of keys) if (obj?.[k] !== undefined && obj?.[k] !== null) return obj[k];
  return undefined;
};

/**
 * Epos Now types Amount as a bare `number` without saying whether it means
 * pounds or pence, so this is configured per shop rather than guessed. Getting
 * it wrong turns £12.97 into £1,297.00, which is why there is no silent default
 * beyond the common case, and why the dashboard states the choice.
 */
export function toMinorUnits(value, amountFormat) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new BadPayload('amount is not a number');
  if (amountFormat === 'minor') {
    if (!Number.isInteger(n)) throw new BadPayload('amount declared as minor units but is not an integer');
    return n;
  }
  return Math.round(n * 100);
}

export function extractItems(raw, amountFormat) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const i of raw.slice(0, 200)) {
    const name = firstOf(i, NAME_KEYS);
    const unit = firstOf(i, UNIT_KEYS);
    if (typeof name !== 'string' || unit === undefined) continue; // skip, don't guess
    let unitPence;
    try {
      unitPence = toMinorUnits(unit, amountFormat);
    } catch {
      continue;
    }
    const qty = Number(firstOf(i, QTY_KEYS) ?? 1);
    out.push({
      name: name.slice(0, 120),
      qty: Number.isFinite(qty) && qty > 0 ? Math.round(qty) : 1,
      unitPence,
    });
  }
  return out;
}

function constantTimeEqual(a, b) {
  const ab = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export const eposnow = {
  label: 'Epos Now',
  secretLabel:
    'Basic Auth key and secret — set these in Epos Now under the webhook’s Advanced settings, then enter the same values here',
  // Two fields rather than one signing secret, because this is Basic Auth.
  credentials: [
    { name: 'username', label: 'API key (username)' },
    { name: 'password', label: 'API secret (password)' },
  ],
  defaultConfig: { amountFormat: 'decimal', currency: 'GBP' },
  // Not a signature scheme — surfaced so the dashboard can say so plainly.
  authNote:
    'Epos Now does not sign its webhooks, so this connection is secured by a shared username and password rather than a signature.',

  verify({ headers, secret }) {
    const header = headers['authorization'];
    if (!header || !secret) return false;
    const [scheme, encoded] = String(header).split(' ');
    if (!/^basic$/i.test(scheme ?? '') || !encoded) return false;

    let expected;
    try {
      expected = JSON.parse(secret);
    } catch {
      return false;
    }
    if (!expected?.username || !expected?.password) return false;

    let decoded;
    try {
      decoded = Buffer.from(encoded, 'base64').toString('utf8');
    } catch {
      return false;
    }
    const sep = decoded.indexOf(':');
    if (sep < 0) return false;

    // Compare both halves in constant time; && would short-circuit on the first.
    const userOk = constantTimeEqual(decoded.slice(0, sep), expected.username);
    const passOk = constantTimeEqual(decoded.slice(sep + 1), expected.password);
    return userOk && passOk;
  },

  parse({ body, headers, config = {} }) {
    // Epos Now names the changed object and action in headers rather than the body.
    const object = String(headers?.['epos-object'] ?? '').toLowerCase();
    const action = String(headers?.['epos-action'] ?? '').toLowerCase();
    if (object && object !== 'transaction') return { kind: 'ignore' };
    if (action && !['create', 'created', 'insert', 'update', 'updated'].includes(action)) {
      return { kind: 'ignore' };
    }

    const txn = body?.Transaction ?? body;
    const id = txn?.Id ?? txn?.TransactionId;
    if (id === undefined || id === null) throw new BadPayload('missing transaction Id');

    // The docs don't state whether the body carries the whole transaction or
    // just an id. Say so loudly rather than silently storing a £0.00 receipt.
    if (txn.Amount === undefined || txn.Amount === null) {
      throw new BadPayload(
        'transaction has no Amount — this webhook appears to send only an id, which needs an API fetch TapReceipt does not do yet',
      );
    }

    const amountFormat = config.amountFormat ?? 'decimal';
    return {
      kind: 'payment',
      providerTxnId: String(id),
      tillRef: pickTillRef([txn.DeviceId !== undefined ? String(txn.DeviceId) : null, txn.LocationId]),
      amountPence: toMinorUnits(txn.Amount, amountFormat),
      currency: config.currency ?? 'GBP',
      items: extractItems(txn.TransactionItems ?? txn.Items, amountFormat),
    };
  },
};
