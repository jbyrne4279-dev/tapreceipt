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

/* ------------------------------------------------------ logo uploads --- */

export const MAX_LOGO_BYTES = 256 * 1024;

/**
 * Identifies an image from its actual bytes, never from the declared MIME type
 * or the filename — both are attacker-controlled on an upload.
 *
 * SVG is deliberately not supported. An SVG can carry script, and this file is
 * served from our own origin, so a malicious one would run in the context of
 * the receipt page. Raster formats cannot do that.
 */
export function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Takes the base64 payload the browser produced from a dropped file and returns
 * what we are willing to store, or throws with a message the shop can act on.
 */
export function parseLogoUpload(dataUrlOrBase64) {
  const raw = String(dataUrlOrBase64 ?? '').trim();
  if (!raw) return null;

  const base64 = raw.startsWith('data:') ? (raw.split(',')[1] ?? '') : raw;
  let buf;
  try {
    buf = Buffer.from(base64, 'base64');
  } catch {
    throw new InvalidBranding('That logo could not be read.');
  }
  if (buf.length === 0) throw new InvalidBranding('That logo file was empty.');
  if (buf.length > MAX_LOGO_BYTES) {
    throw new InvalidBranding(`Logo must be under ${Math.round(MAX_LOGO_BYTES / 1024)} KB.`);
  }

  const contentType = detectImageType(buf);
  if (!contentType) {
    throw new InvalidBranding('Logo must be a PNG, JPEG, GIF or WebP image. SVG is not accepted.');
  }
  return { contentType, base64: buf.toString('base64'), bytes: buf.length };
}
