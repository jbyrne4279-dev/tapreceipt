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
    // A VAT code per line is how a paper receipt shows which items were
    // standard-rated, and it is what a business customer needs to reclaim.
    const vatCode = String(i.vatCode ?? i.vat_code ?? '').trim().slice(0, 4).toUpperCase();
    out.push({ name: i.name.slice(0, 120), qty, unitPence, ...(vatCode ? { vatCode } : {}) });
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

/**
 * The card details a printed receipt carries.
 *
 * Card networks require several of these on an in-person receipt — the AID,
 * the application name, the account type — so a retailer that cannot show
 * them cannot use this as its receipt of record.
 *
 * Deliberately narrow. Only the last four digits, never the full number, and
 * nothing that could authorise a payment. The EMV values here are the same
 * ones a till prints on paper; they identify a transaction, they do not
 * enable one.
 */
export function normalisePayment(raw = {}) {
  const str = (v, max = 60) => {
    const s = String(v ?? '').trim();
    return s ? s.slice(0, max) : null;
  };
  const last4 = String(raw.last4 ?? '').replace(/\D/g, '').slice(-4);

  const payment = {
    brand: str(raw.brand, 30),              // "Mastercard"
    funding: str(raw.funding, 20),          // "debit" / "credit"
    last4: last4.length === 4 ? last4 : null,
    entry: str(raw.entry, 24),              // "contactless" / "chip"
    aid: str(raw.aid, 32),                  // EMV dedicated file name
    application: str(raw.application, 40),  // EMV application preferred name
    accountType: str(raw.accountType, 20),
    authCode: str(raw.authCode, 24),
    merchantId: str(raw.merchantId, 32),
    terminalId: str(raw.terminalId, 32),
    reference: str(raw.reference, 40),      // the provider's own transaction ref
    method: str(raw.method, 24) ?? (last4 ? 'card' : null),
  };
  return Object.values(payment).some(Boolean) ? payment : null;
}
