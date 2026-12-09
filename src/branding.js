/**
 * Shop-supplied receipt branding.
 *
 * Everything here is typed by a shop and rendered on a page customers open, so
 * it is validated on the way in as well as escaped on the way out. A colour
 * that isn't a colour, or a logo URL that is really `javascript:`, must never
 * reach the template — escaping alone would not save a value interpolated into
 * a style attribute or an href.
 */

const HEX = /^#[0-9a-fA-F]{6}$/;

export const FIELDS = {
  headerLine: { max: 80, label: 'Address or strapline' },
  phone: { max: 40, label: 'Phone' },
  vatNumber: { max: 30, label: 'VAT number' },
  returnsPolicy: { max: 300, label: 'Returns policy' },
  footerText: { max: 200, label: 'Thank-you message' },
  promoText: { max: 200, label: 'Offer or message' },
};

export class InvalidBranding extends Error {}

/** Only http(s) image URLs. Blocks javascript:, data: and protocol-relative. */
export function cleanLogoUrl(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  let u;
  try {
    u = new URL(v);
  } catch {
    throw new InvalidBranding('Logo URL must be a full web address starting https://');
  }
  if (u.protocol !== 'https:') {
    throw new InvalidBranding('Logo URL must start with https:// so it loads on every phone.');
  }
  if (v.length > 500) throw new InvalidBranding('That logo URL is too long.');
  return u.toString();
}

export function cleanColour(raw, fallback = '#1a6fa8') {
  const v = String(raw ?? '').trim();
  if (!v) return fallback;
  if (!HEX.test(v)) throw new InvalidBranding('Colour must be a hex value such as #1a6fa8.');
  return v.toLowerCase();
}

/** VAT as a percentage, 0–100, or null. UK prices are VAT-inclusive. */
export function cleanVatRate(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new InvalidBranding('VAT rate must be a percentage between 0 and 100.');
  }
  return n;
}

export function cleanPromoUrl(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  let u;
  try {
    u = new URL(v);
  } catch {
    throw new InvalidBranding('Offer link must be a full web address.');
  }
  if (!['https:', 'http:'].includes(u.protocol)) {
    throw new InvalidBranding('Offer link must be an http or https address.');
  }
  return u.toString();
}

/** Builds a stored branding object from submitted form fields. */
export function parseBranding(body = {}) {
  const out = {
    logoUrl: cleanLogoUrl(body.logoUrl),
    accentColour: cleanColour(body.accentColour),
    vatRate: cleanVatRate(body.vatRate),
    promoUrl: cleanPromoUrl(body.promoUrl),
  };
  for (const [key, spec] of Object.entries(FIELDS)) {
    const v = String(body[key] ?? '').trim();
    if (v.length > spec.max) throw new InvalidBranding(`${spec.label} is too long (max ${spec.max}).`);
    out[key] = v || null;
  }
  return out;
}

/**
 * VAT included in a gross total, in pence. UK retail prices include VAT, so
 * this is extracted from the total rather than added to it.
 */
export function vatFromGross(grossPence, ratePercent) {
  if (!ratePercent) return null;
  const r = ratePercent / 100;
  return Math.round(grossPence - grossPence / (1 + r));
}
