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

export const MAX_HEADER_LINES = 8;
export const HEADER_LINE_MAX = 80;

export const FIELDS = {
  vatNumber: { max: 30, label: 'VAT number' },
  returnsPolicy: { max: 300, label: 'Returns policy' },
  footerText: { max: 200, label: 'Thank-you message' },
  promoText: { max: 200, label: 'Offer or message' },
};

/**
 * Which blocks can be aligned, and where they sit by default.
 *
 * A till receipt is a narrow column, so alignment is the only positioning that
 * survives every phone width and an 80mm printer. Free x/y positions would
 * overlap or fall off-screen on a narrow handset.
 */
export const ALIGNABLE = {
  alignLogo:      { label: 'Logo',             default: 'centre' },
  alignShopName:  { label: 'Shop name',        default: 'centre' },
  alignHeader:    { label: 'Lines under the name', default: 'centre' },
  alignPromo:     { label: 'Offer box',        default: 'centre' },
  alignFooter:    { label: 'Footer',           default: 'centre' },
};

/**
 * Every fixed string on a receipt, so a shop can word its own.
 *
 * Stored as null when it matches the built-in wording, so a shop that has
 * never touched these keeps the fingerprint it had before the fields existed
 * and does not start showing as an edited style.
 */
export const LABELS = {
  labelItemsCol:  { max: 40,  default: 'QTY  DESCRIPTION', label: 'Items column' },
  labelAmountCol: { max: 24,  default: 'AMOUNT',           label: 'Amount column' },
  labelTotal:     { max: 40,  default: 'BALANCE DUE',      label: 'Total' },
  labelVat:       { max: 60,  default: 'Includes VAT at {rate}%', label: 'VAT line',
                    hint: '{rate} is replaced by your VAT rate' },
  labelItemCount: { max: 40,  default: 'Number of items:', label: 'Item count' },
  labelCode:      { max: 40,  default: 'Receipt no.',      label: 'Receipt number' },
  labelKeep:      { max: 120, default: 'Bookmark this page to keep your receipt.',
                    label: 'Keep-it line' },
  labelNoItems:   { max: 60,  default: 'Total only \u2014 no itemised lines',
                    label: 'When there are no item lines' },
};

/** Blocks a shop can switch off. All shown unless turned off. */
export const TOGGLES = {
  hideItemCount: { label: 'Number of items' },
  hideCode:      { label: 'Receipt number' },
  hideKeep:      { label: 'Keep-it line' },
  hideTime:      { label: 'Date and time' },
};

/**
 * Where the offer box sits in the receipt.
 *
 * Above the items is the paper-receipt convention and gets read first; below
 * the total catches someone checking what they paid; at the very bottom is
 * where supermarket vouchers usually print.
 */
/**
 * How a receipt looks.
 *
 * `classic` is the paper-till look: monospace, dashed rules, tight spacing.
 * `modern` follows Apple's typographic conventions — the system font (real SF
 * Pro on an iPhone, which is what most customers tap with), hairline rules,
 * generous spacing and a single large figure for the amount.
 *
 * SF Pro itself is never shipped: Apple's licence does not permit hosting it,
 * and the system stack gives the genuine article on Apple devices anyway.
 */
export const THEMES = {
  modern: 'Modern',
  classic: 'Classic till',
};

export const PROMO_SLOTS = {
  top: 'Above the items',
  afterTotal: 'Under the total',
  bottom: 'At the very bottom',
};

export class InvalidBranding extends Error {}

const ALIGNMENTS = new Set(['left', 'centre', 'right']);

/** An alignment, or null when it is the built-in one for that block. */
export function cleanAlign(raw, key) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!ALIGNMENTS.has(v)) return null;
  return v === ALIGNABLE[key]?.default ? null : v;
}

/** A label, or null when it matches the built-in wording. */
export function cleanLabel(raw, key) {
  const spec = LABELS[key];
  if (!spec) return null;
  const v = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!v || v === spec.default) return null;
  if (v.length > spec.max) {
    throw new InvalidBranding(`${spec.label} must be ${spec.max} characters or fewer.`);
  }
  return v;
}

/**
 * The form shows these as "what to show", so a ticked box means shown and the
 * stored field is its opposite. An unticked checkbox posts nothing at all,
 * which is why the form also sends a marker: without it, a post that simply
 * omits this section would read as "hide everything".
 */
/** The receipt theme, or null for the default. */
export function cleanTheme(raw) {
  const v = String(raw ?? '').trim();
  if (!Object.prototype.hasOwnProperty.call(THEMES, v)) return null;
  return v === 'modern' ? null : v;
}

/**
 * Promoted products shown on the receipt.
 *
 * Space a shop can sell, or use for its own lines. Capped at three: a receipt
 * that is mostly advertising stops being a receipt, and the customer came for
 * the thing they just bought.
 */
export function parsePromotions(body = {}) {
  const titles = [].concat(body.promoItemTitle ?? []);
  const details = [].concat(body.promoItemDetail ?? []);
  const urls = [].concat(body.promoItemUrl ?? []);
  const images = [].concat(body.promoItemImage ?? []);
  const out = [];
  for (let i = 0; i < titles.length && out.length < 3; i++) {
    const title = String(titles[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!title) continue;
    // Rethrown by row: "Offer link must be http or https" gives no clue which
    // of three promotions the shop needs to fix.
    const at = (fn, value, what) => {
      try {
        return fn(value);
      } catch (e) {
        if (e instanceof InvalidBranding) {
          throw new InvalidBranding(`Promotion ${i + 1}: ${what} must be an http or https address.`);
        }
        throw e;
      }
    };
    const url = at(cleanPromoUrl, urls[i], 'the link');
    const image = at(cleanPromoImage, images[i], 'the image');
    out.push({
      title,
      detail: String(details[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || null,
      url,
      image,
    });
  }
  return out;
}

/**
 * A promotion image: a full https address, or a path on this site.
 *
 * A link has to be absolute, because a customer tapping it leaves. An image
 * does not: a shop can point at a picture we serve, and that is the better
 * answer anyway — a receipt whose artwork lives on someone else's host shows
 * a broken box the day that host has a bad afternoon.
 */
export function cleanPromoImage(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  // Same-origin only: a protocol-relative "//evil.test/x" is not a local path.
  if (v.startsWith('/') && !v.startsWith('//')) {
    if (/[\s"'<>\\]/.test(v)) {
      throw new InvalidBranding('Image path must not contain spaces or quotes.');
    }
    return v.slice(0, 300);
  }
  return cleanPromoUrl(v);
}

/** Where the offer sits, or null for the built-in position. */
export function cleanPromoSlot(raw) {
  const v = String(raw ?? '').trim();
  if (!Object.prototype.hasOwnProperty.call(PROMO_SLOTS, v)) return null;
  // 'top' is the built-in, stored as null so an untouched offer keeps the
  // fingerprint it had before this field existed.
  return v === 'top' ? null : v;
}

export const cleanToggle = (raw) => (raw === '1' || raw === 'on' || raw === true ? null : true);

/** The wording to print for a label, falling back to the built-in. */
export const labelFor = (branding, key) =>
  (branding?.[key] ?? '') || LABELS[key].default;

/**
 * The CSS text-align for a block.
 *
 * Only ever one of three fixed strings. cleanAlign already rejects anything
 * else on the way in, but this value is interpolated straight into a style
 * attribute, and a stored record that predates that validation — or one
 * written directly to the database — would otherwise reach the page. Safe by
 * construction beats safe by upstream habit.
 */
export const alignFor = (branding, key) => {
  const raw = branding?.[key] ?? ALIGNABLE[key]?.default ?? 'centre';
  if (raw === 'left') return 'left';
  if (raw === 'right') return 'right';
  return 'center';
};

/**
 * Header lines are a free list: a shop might want an address over three lines,
 * a phone number, a company number and a strapline, and the old two fixed
 * fields could not express that.
 */
export function parseHeaderLines(body = {}) {
  // Fall back to the two fixed fields this replaced, so an old cached form or
  // an integration still posting them is not silently dropped.
  const raw =
    body.headerLines ??
    body['headerLines[]'] ??
    [body.headerLine, body.phone].filter(Boolean);
  const list = (Array.isArray(raw) ? raw : [raw])
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);

  if (list.length > MAX_HEADER_LINES) {
    throw new InvalidBranding(`At most ${MAX_HEADER_LINES} header lines.`);
  }
  for (const line of list) {
    if (line.length > HEADER_LINE_MAX) {
      throw new InvalidBranding(`Header lines must be under ${HEADER_LINE_MAX} characters.`);
    }
  }
  return list;
}

/**
 * Reading side. Branding saved before header lines existed has `headerLine`
 * and `phone`, so fold those in rather than losing a shop's address on upgrade.
 */
export function headerLinesOf(branding = {}) {
  if (Array.isArray(branding.headerLines)) return branding.headerLines;
  return [branding.headerLine, branding.phone].filter(Boolean);
}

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

/**
 * Logo size as a percentage of its default box, 40 to 200.
 *
 * Clamped rather than rejected: this comes from a slider, so a value outside
 * the range means a stale or hand-edited form, not something worth stopping a
 * save for. 100 is the default and is stored as null so an untouched logo
 * keeps the same fingerprint it had before this field existed.
 */
export function cleanLogoScale(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return null;
  const clamped = Math.min(200, Math.max(40, n));
  return clamped === 100 ? null : clamped;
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
    logoScale: cleanLogoScale(body.logoScale),
    promoUrl: cleanPromoUrl(body.promoUrl),
    promoSlot: cleanPromoSlot(body.promoSlot),
    theme: cleanTheme(body.theme),
    promotions: parsePromotions(body),
    headerLines: parseHeaderLines(body),
    ...parseLayout(body),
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

/**
 * Branding for the live preview.
 *
 * Saving must reject bad input; previewing must not. Someone halfway through
 * typing "#1a6fa8" has "#1a6" in the box, and throwing on every keystroke would
 * make the preview flicker between an error and a render. So anything invalid
 * silently falls back to its default here, and the strict parser still guards
 * what actually gets stored.
 */
export function parseBrandingForPreview(body = {}) {
  const safe = (fn, fallback) => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };

  const out = {
    logoUrl: safe(() => cleanLogoUrl(body.logoUrl), null),
    accentColour: safe(() => cleanColour(body.accentColour), '#1a6fa8'),
    vatRate: safe(() => cleanVatRate(body.vatRate), null),
    logoScale: safe(() => cleanLogoScale(body.logoScale), null),
    promoUrl: safe(() => cleanPromoUrl(body.promoUrl), null),
    promoSlot: safe(() => cleanPromoSlot(body.promoSlot), null),
    theme: safe(() => cleanTheme(body.theme), null),
    promotions: safe(() => parsePromotions(body), []),
    headerLines: safe(() => parseHeaderLines(body), []),
    ...safe(() => parseLayout(body), {}),
  };
  for (const [key, spec] of Object.entries(FIELDS)) {
    const v = String(body[key] ?? '').trim();
    out[key] = v ? v.slice(0, spec.max) : null;
  }
  return out;
}

/**
 * Turns a pending upload into a data: URL safe to show in the preview only.
 *
 * The bytes are sniffed and the URL rebuilt from what we actually found, so a
 * file claiming to be a PNG cannot smuggle anything else through. This never
 * reaches the database — cleanLogoUrl still refuses data: URLs on save.
 */
export function previewLogoDataUrl(raw) {
  const parsed = parseLogoUpload(raw);
  if (!parsed) return null;
  return `data:${parsed.contentType};base64,${parsed.base64}`;
}

/**
 * A stable string for a branding object, so two can be compared.
 *
 * Used to work out which saved style is actually live. Comparing beats storing
 * "last applied": a stored pointer keeps claiming you are on Christmas after
 * you have changed the colour, which is worse than showing nothing.
 *
 * Empty string, undefined and null all mean "not set" across the form, the
 * database and older saved styles, so they fold together here.
 */
export function brandingFingerprint(b = {}) {
  const blank = (v) => (v === undefined || v === '' ? null : v);
  const keys = [
    ...Object.keys(FIELDS), 'logoUrl', 'accentColour', 'vatRate', 'logoScale', 'promoUrl', 'promoSlot', 'theme',
    ...LAYOUT_KEYS,
  ].sort();
  const flat = keys.map((k) => [k, blank(b?.[k] ?? null)]);
  // Order matters: the header lines are printed top to bottom as given.
  const lines = Array.isArray(b?.headerLines) ? b.headerLines.map((l) => String(l ?? '')) : [];
  const promos = Array.isArray(b?.promotions)
    ? b.promotions.map((p) => [p?.title ?? '', p?.detail ?? '', p?.url ?? '', p?.image ?? ''])
    : [];
  return JSON.stringify([flat, lines, promos]);
}

/** The saved style matching the live branding, or null if it matches none. */
export function activeStyleId(branding, styles = []) {
  const live = brandingFingerprint(branding);
  return styles.find((s) => brandingFingerprint(s.branding) === live)?.id ?? null;
}

/** Alignment, labels and toggles, all stored as null when left at the default. */
export function parseLayout(body = {}) {
  const out = {};
  for (const key of Object.keys(ALIGNABLE)) out[key] = cleanAlign(body[key], key);
  for (const key of Object.keys(LABELS)) out[key] = cleanLabel(body[key], key);
  // Only read the toggles when the form that owns them was actually submitted.
  if (body.layoutForm === '1') {
    for (const key of Object.keys(TOGGLES)) out[key] = cleanToggle(body[`show_${key}`]);
  }
  return out;
}

/** Every stored key, so the fingerprint sees layout changes too. */
export const LAYOUT_KEYS = [
  ...Object.keys(ALIGNABLE), ...Object.keys(LABELS), ...Object.keys(TOGGLES),
];
