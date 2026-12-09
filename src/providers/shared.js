export class BadPayload extends Error {}

/** First non-empty candidate, trimmed. */
export function pickTillRef(candidates) {
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim().slice(0, 120);
  }
  return null;
}

/**
 * Line items are optional everywhere. Most payment processors only know the
 * total — itemised lines come from the POS/EPOS, not the card terminal — so a
 * receipt with no lines is normal and shows just the total.
 */
export function normaliseItems(raw) {
  let arr = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const i of arr.slice(0, 200)) {
    if (!i || typeof i.name !== 'string') continue;
    const unitPence = Number(i.unitPence ?? i.unit_pence);
    const qty = Number(i.qty ?? 1);
    if (!Number.isInteger(unitPence) || !Number.isInteger(qty)) continue;
    out.push({ name: i.name.slice(0, 120), qty, unitPence });
  }
  return out;
}

/** Guards a refund before it reaches the database. */
export function validateRefund(n) {
  if (!n.originalTxnId || typeof n.originalTxnId !== 'string') {
    throw new BadPayload('refund missing original transaction id');
  }
  if (!Number.isInteger(n.amountPence) || n.amountPence < 0) {
    throw new BadPayload('refund amount must be a non-negative integer of minor units');
  }
  return { originalTxnId: n.originalTxnId.slice(0, 120), amountPence: n.amountPence };
}

/** Guards every adapter's output before it reaches the database. */
export function validateNormalised(n) {
  if (!n.providerTxnId || typeof n.providerTxnId !== 'string') throw new BadPayload('missing transaction id');
  if (!Number.isInteger(n.amountPence) || n.amountPence < 0) throw new BadPayload('amount must be a non-negative integer of minor units');
  if (!n.currency || typeof n.currency !== 'string') throw new BadPayload('missing currency');
  return {
    providerTxnId: n.providerTxnId.slice(0, 120),
    tillRef: n.tillRef ?? null,
    amountPence: n.amountPence,
    currency: n.currency.slice(0, 3).toUpperCase(),
    items: Array.isArray(n.items) ? n.items : [],
  };
}
