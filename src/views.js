import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { vatFromGross, headerLinesOf, labelFor, alignFor, PROMO_SLOTS, THEMES } from './branding.js';
import bwip from 'bwip-js';

/**
 * A Code 128 barcode of the receipt's own code.
 *
 * SVG rather than a raster, so it stays crisp on any screen and survives
 * offline with the rest of the page. It encodes the code a till assistant
 * looks up during a return, nothing more — it is not an exit-gate code, which
 * only the retailer's own till software can produce.
 *
 * Never allowed to break a receipt: a barcode that will not render is left
 * out, because the receipt matters and the barcode is a convenience.
 */
/** Printed by the page and by the saved image alike, so they live here and
 *  travel to the browser in the payload rather than being typed out twice. */
export const PAY_LABELS = {
  aid: 'AID', pan: 'PAN', account: 'Account', authcode: 'Auth code',
  merchant: 'Merchant', terminal: 'Terminal', reference: 'Reference',
};
export const KEEP_UNTIL = 'Available until';

function barcodeSvg(code) {
  if (!code) return '';
  try {
    return (bwip.default ?? bwip).toSVG({
      bcid: 'code128', text: String(code), height: 11, includetext: false, paddingwidth: 0,
    });
  } catch {
    return '';
  }
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const money = (pence, currency = 'GBP') =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(pence / 100);

/**
 * Share and save-as-image. The image is drawn on a canvas rather than
 * screenshotting the DOM, so there is no third-party library and the output is
 * deterministic.
 *
 * Platform reality, which the copy states rather than hides: a web page cannot
 * write to the photo library itself. On Android a download reaches the gallery;
 * on iOS it lands in Files, so the image is also shown inline for a long-press
 * "Add to Photos", which is the only route Safari offers.
 */
// Read verbatim from its own file. It must NOT be inlined in a template
// literal: that strips every backslash, which silently broke the regexes in
// the filename sanitiser.
/**
 * The save-and-share script, served as its own file rather than inlined.
 *
 * It is byte-identical on every receipt of every shop and was five of the
 * nine kilobytes each tap cost. The URL carries a hash of the contents, so it
 * can be cached forever and a deploy still reaches people immediately.
 */
export const RECEIPT_SCRIPT = readFileSync(
  new URL('./receipt-client.js', import.meta.url), 'utf8',
);
export const RECEIPT_SCRIPT_URL = `/receipt-${createHash('sha256')
  .update(RECEIPT_SCRIPT).digest('hex').slice(0, 12)}.js`;

const shell = (title, body, accent = '#1a6fa8', theme = 'classic') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#e9eef2;display:flex;justify-content:center;padding:22px 14px 40px;
       font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#0a1f3c}
  .paper{background:#fff;width:100%;max-width:380px;border-radius:4px;
         box-shadow:0 6px 26px rgba(10,31,60,.14);overflow:hidden;
         font-family:ui-monospace,Menlo,Consolas,"Liberation Mono",monospace}
  .pad{padding:0 22px}
  .mid{text-align:center}
  .logo{width:170px;max-height:46px;height:auto;object-fit:contain;margin:26px auto 14px;display:block}
  .shop{font-size:19px;font-weight:700;letter-spacing:.5px;margin:26px 0 0;color:${accent}}
  .logo + .shop{margin-top:0}
  .meta{font-size:11px;color:#5a7183;line-height:1.55;margin:8px 0 0}
  .rule{border:0;border-top:1px dashed #d7e0e8;margin:18px 22px}
  table{width:100%;border-collapse:collapse}
  th{font-size:10px;font-weight:400;color:#90a4ae;text-align:left;padding-bottom:6px;letter-spacing:.5px}
  th.r,td.r{text-align:right}
  td{font-size:12.5px;padding:3px 0;vertical-align:top}
  td.qty{width:26px;color:#5a7183}
  .balance td{font-size:15px;font-weight:700;padding-top:14px}
  .vat td{font-size:11px;color:#6b8296;padding-top:4px}
  .count{font-size:11px;color:#5a7183;margin:0}
  .code{font-size:12px;font-weight:700;letter-spacing:1px;margin:10px 0 0}
  .thanks{font-size:11px;font-weight:700;color:#5a7183;letter-spacing:.8px;margin:14px 0 0}
  .note{font-size:10.5px;color:#90a4ae;line-height:1.5;margin:14px 0 0}
  .refund{margin:0 22px 14px;padding:9px 12px;border-radius:4px;background:#fdecea;color:#b3261e;
          font-size:12px;font-weight:700;text-align:center;letter-spacing:.5px}
  .refund.partial{background:#fff6e5;color:#8a5a00}
  .promo{margin:16px 22px 0;padding:10px 12px;border-radius:4px;background:#f3f8fc;
         border:1px dashed ${accent};font-size:11.5px;text-align:center;line-height:1.5}
  .promo a{color:${accent};font-weight:700}
  .vatCode{font-size:9.5px;color:#90a4ae;width:12px;text-align:right;
           vertical-align:baseline;padding-left:4px}
  td.unit{color:#6b8296;padding-right:10px;padding-left:10px}
  th.r + th.r, td.r + td.r{padding-left:8px}
  table.pay td{font-size:11px;padding:2px 0;color:#5a7183}
  table.pay td.pk{width:92px;color:#90a4ae}
  table.pay td.pv{text-align:right;word-break:break-all}
  .barcode{margin:12px auto 0;max-width:230px}
  .barcode svg{width:100%;height:auto;display:block}
  .promos{margin:16px 22px 0;display:flex;flex-direction:column;gap:8px}
  .promoItem{display:flex;align-items:center;gap:11px;padding:10px 12px;border-radius:4px;
             background:#f7fafc;border:1px solid #e4edf4;text-decoration:none;color:inherit}
  .promoItem .pImg{width:42px;height:42px;border-radius:4px;object-fit:cover;flex:0 0 auto;
                   background:#eef3f7}
  .promoItem .pText{display:flex;flex-direction:column;gap:2px;min-width:0}
  .promoItem strong{font-size:12.5px;font-weight:700}
  .promoItem .pDetail{font-size:11px;color:#6b8296;line-height:1.4}
  .acts{display:flex;gap:9px;padding:6px 22px 24px}
  .acts button{flex:1;font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px;
               font-weight:600;padding:11px 8px;border:0;border-radius:8px;background:${accent};
               color:#fff;cursor:pointer}
  .acts button.alt{background:#eef3f7;color:#3d5a73}
  .acts button:active{opacity:.85}
  .msg{padding:34px 24px;text-align:center;font-family:system-ui,sans-serif}
  .toast{position:fixed;left:50%;transform:translateX(-50%);bottom:26px;background:#0a1f3c;color:#fff;
         padding:10px 18px;border-radius:999px;font-size:14px;opacity:0;transition:opacity .2s;
         pointer-events:none;font-family:system-ui,sans-serif}
  .toast.on{opacity:1}
  ${theme === 'modern' ? MODERN_CSS : ''}
</style></head><body><div class="paper">${body}</div></body></html>`;

export function receiptPage(r, shopName, branding = {}, { preview = false } = {}) {
  const accent = branding.accentColour || '#1a6fa8';
  const name = shopName ?? r.shopId;

  const when = new Date(r.createdAt).toLocaleString('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London',
  });
  // A missing or unparseable expiry drops the line rather than printing
  // "Invalid Date" at a customer, which is worse than saying nothing.
  const untilDate = new Date(r.expiresAt ?? NaN);
  const until = Number.isNaN(untilDate.getTime())
    ? null
    : untilDate.toLocaleDateString('en-GB', { dateStyle: 'medium' });

  // Centred header block, as on a till receipt: who, where, when, VAT number.
  const headerLines = [...headerLinesOf(branding), branding.hideTime ? null : when]
    .concat(branding.vatNumber ? [`VAT No: ${branding.vatNumber}`] : [])
    .filter(Boolean);

  // Alignment is per block, so a shop can left-align its logo and keep the
  // address centred. `al` yields a style attribute only when it differs from
  // the built-in, keeping the markup unchanged for a shop that has not
  // touched any of this.
  const al = (key) => {
    const v = alignFor(branding, key);
    return v === 'center' ? '' : ` style="text-align:${v}"`;
  };
  const lbl = (key) => labelFor(branding, key);

  // On by default, as a paper till receipt has it: PRICE beside AMOUNT, even
  // where the two match. A shop that finds it noisy can switch it off.
  const showUnit = !branding.hideUnitPrice;
  const anyVat = (r.items || []).some((i) => i.vatCode);
  const cols = 2 + (showUnit ? 1 : 0) + 1 + (anyVat ? 1 : 0);

  // Width is set, not capped. max-width alone only shrinks: a logo narrower
  // than the box would ignore the slider entirely when dragged right, so
  // "bigger" would silently do nothing for exactly the people most likely to
  // reach for it. max-height still bounds a tall logo, and the aspect ratio is
  // preserved because height is left to the browser.
  const scale = Number(branding.logoScale) || 100;
  const logoStyle =
    ` style="width:${Math.round(170 * scale / 100)}px;max-height:${Math.round(46 * scale / 100)}px"`;
  const logo = branding.logoUrl
    ? `<img class="logo" src="${esc(branding.logoUrl)}" alt="${esc(name)}"${logoStyle}>`
    : '';

  const itemCount = r.items.reduce((a, i) => a + i.qty, 0);

  const rows = r.items.length
    ? r.items
        .map(
          // The VAT code trails the amount, as it does on paper. Beside the
          // name it wrapped onto its own line on a narrow phone.
          (i) => `<tr><td class="qty">${esc(i.qty)}</td>
                  <td>${esc(i.name)}</td>
                  ${showUnit ? `<td class="r unit">${money(i.unitPence, r.currency)}</td>` : ''}
                  <td class="r">${money(i.unitPence * i.qty, r.currency)}</td>
                  ${anyVat ? `<td class="vatCode">${esc(i.vatCode || '')}</td>` : ''}
                  </tr>`,
        )
        .join('')
    : `<tr><td colspan="${cols}" style="color:#6b8296">${esc(lbl('labelNoItems'))}</td></tr>`;

  /**
   * What the card terminal printed.
   *
   * Card networks require the AID, the application name and the account type
   * on an in-person receipt, so a shop that cannot show them cannot use this
   * as its receipt of record. Only what a paper slip already carries: the last
   * four digits, never the full number.
   */
  const pay = branding.hidePayment ? null : r.payment;
  const payRow = (label, value) =>
    value ? `<tr><td class="pk">${esc(label)}</td><td class="pv">${esc(value)}</td></tr>` : '';
  const paymentBlock = pay
    ? `<hr class="rule">
       <div class="pad">
         <table class="pay">
           <tbody>
             ${payRow(lbl('labelTender'), [pay.funding, pay.brand].filter(Boolean)
               .join(' ').toUpperCase() || pay.method)}
             ${payRow(PAY_LABELS.aid, pay.aid)}
             ${payRow(PAY_LABELS.pan, pay.last4
               ? `\u2022\u2022\u2022\u2022 ${pay.last4}${pay.entry ? `  ${pay.entry.toUpperCase()}` : ''}`
               : null)}
             ${payRow(PAY_LABELS.account, pay.accountType)}
             ${payRow(PAY_LABELS.authcode, pay.authCode)}
             ${payRow(PAY_LABELS.merchant, pay.merchantId)}
             ${payRow(PAY_LABELS.terminal, pay.terminalId)}
             ${payRow(PAY_LABELS.reference, pay.reference)}
           </tbody>
         </table>
       </div>`
    : '';

  const vat = vatFromGross(r.amountPence, branding.vatRate);
  const leadCols = 2 + (showUnit ? 1 : 0);
  const tailCell = anyVat ? '<td></td>' : '';
  const vatRow = vat
    ? `<tr class="vat"><td colspan="${leadCols}">${esc(
        lbl('labelVat').replace('{rate}', String(branding.vatRate)),
      )}</td>
       <td class="r">${money(vat, r.currency)}</td>${tailCell}</tr>`
    : '';

  let banner = '';
  if (r.refundedPence > 0) {
    banner =
      r.refundedPence >= r.amountPence
        ? `<div class="refund">REFUNDED IN FULL</div>`
        : `<div class="refund partial">PART REFUNDED — ${money(r.refundedPence, r.currency)} OF ${money(r.amountPence, r.currency)}</div>`;
  }

  // An unrecognised stored theme renders as modern rather than failing: a
  // receipt with no styling at all would be worse than the wrong styling.
  const theme = branding.theme === 'classic' ? 'classic' : 'modern';

  // Only the three known slots; an unrecognised stored value falls back to the
  // built-in position rather than silently dropping the offer off the receipt.
  const slot = Object.prototype.hasOwnProperty.call(PROMO_SLOTS, branding.promoSlot ?? '')
    ? branding.promoSlot
    : 'top';
  /**
   * Promoted products. Space a shop can sell, or use for its own lines.
   *
   * An image is loaded from wherever the shop points it, so referrers are
   * suppressed: a third party should not learn which customer opened which
   * receipt and when, on a product whose whole claim is that it collects
   * nothing about the shopper.
   */
  const promotions = Array.isArray(branding.promotions) ? branding.promotions.slice(0, 3) : [];
  const promoBlock = promotions.length
    ? `<div class="promos">
         ${promotions.map((pr) => {
           const inner = `${pr.image
             ? `<img class="pImg" src="${esc(pr.image)}" alt="" loading="lazy"
                  referrerpolicy="no-referrer">`
             : ''}
              <span class="pText"><strong>${esc(pr.title)}</strong>${
                pr.detail ? `<span class="pDetail">${esc(pr.detail)}</span>` : ''
              }</span>`;
           return pr.url
             ? `<a class="promoItem" href="${esc(pr.url)}" rel="noopener nofollow noreferrer"
                  target="_blank">${inner}</a>`
             : `<div class="promoItem">${inner}</div>`;
         }).join('')}
       </div>`
    : '';

  const promo = branding.promoText
    ? `<div class="promo"${al('alignPromo')}>${esc(branding.promoText)}${
        branding.promoUrl
          ? ` <a href="${esc(branding.promoUrl)}" target="_blank" rel="noopener noreferrer">More</a>`
          : ''
      }</div>`
    : '';

  const payload = JSON.stringify({
    shop: name,
    header: headerLines,
    code: r.code ?? null,
    theme,
    accent,
    currency: r.currency,
    items: r.items,
    itemCount,
    total: r.amountPence,
    vat: vat ? { amount: vat, rate: branding.vatRate } : null,
    footer: branding.footerText ?? null,
    showUnit,
    anyVat,
    payment: pay,
    returns: branding.returnsPolicy ?? null,
    promoText: branding.promoText ?? null,
    promotions,
    until,
    // Whether to draw the barcode. The bars themselves are read off the page
    // the customer is looking at, rather than sent a second time in here.
    barcode: Boolean(r.code && !branding.hideBarcode),
    labels: {
      itemsCol: lbl('labelItemsCol'),
      amountCol: lbl('labelAmountCol'),
      priceCol: lbl('labelPriceCol'),
      tender: lbl('labelTender'),
      pay: PAY_LABELS,
      // Only the wording that will actually be drawn. Sending a label for a
      // block the shop has switched off puts that text in the response of a
      // receipt that does not show it.
      ...(branding.hideKeep ? {} : { keep: lbl('labelKeep') }),
      ...(branding.hideKeep || !until ? {} : { keepUntil: KEEP_UNTIL }),
      total: lbl('labelTotal'),
      vat: lbl('labelVat'),
      ...(branding.hideItemCount ? {} : { itemCount: lbl('labelItemCount') }),
      ...(branding.hideCode ? {} : { code: lbl('labelCode') }),
      noItems: lbl('labelNoItems'),
    },
    hide: {
      itemCount: Boolean(branding.hideItemCount),
      code: Boolean(branding.hideCode),
      keep: Boolean(branding.hideKeep),
    },
    logoScale: Number(branding.logoScale) || null,
    logoUrl:
      typeof branding.logoUrl === 'string' && branding.logoUrl.startsWith('/logo/')
        ? branding.logoUrl
        : null,
  });

  return shell(
    'Your receipt',
    `<div class="pad mid">
       ${logo ? `<div${al('alignLogo')}>${logo}</div>` : ''}
       <p class="shop"${al('alignShopName')}>${esc(name)}</p>
       ${headerLines.length
         ? `<p class="meta"${al('alignHeader')}>${headerLines.map(esc).join('<br>')}</p>`
         : ''}
     </div>
     ${slot === 'top' ? promo : ''}
     <hr class="rule">
     ${banner}
     <div class="pad">
       <table>
         <thead><tr><th colspan="2">${esc(lbl('labelItemsCol'))}</th>
             ${showUnit ? `<th class="r">${esc(lbl('labelPriceCol'))}</th>` : ''}
             <th class="r">${esc(lbl('labelAmountCol'))}</th>
             ${anyVat ? '<th></th>' : ''}</tr></thead>
         <tbody>
           ${rows}
           <tr class="balance"><td colspan="${leadCols}">${esc(lbl('labelTotal'))}</td>
               <td class="r">${money(r.amountPence, r.currency)}</td>${tailCell}</tr>
           ${vatRow}
         </tbody>
       </table>
     </div>
     ${paymentBlock}
     ${slot === 'afterTotal' ? promo : ''}
     <hr class="rule">
     <div class="pad mid"${al('alignFooter')}>
       ${branding.hideItemCount
         ? ''
         : `<p class="count">${esc(lbl('labelItemCount'))} ${esc(itemCount)}</p>`}
       ${r.code && !branding.hideCode
         ? `<p class="code">${esc(lbl('labelCode'))} ${esc(r.code)}</p>`
         : ''}
       ${r.code && !branding.hideBarcode
         ? `<div class="barcode" aria-label="Receipt number ${esc(r.code)} as a barcode">
              ${barcodeSvg(r.code)}</div>`
         : ''}
       ${branding.returnsPolicy ? `<p class="note">${esc(branding.returnsPolicy)}</p>` : ''}
       ${branding.footerText ? `<p class="thanks">${esc(branding.footerText.toUpperCase())}</p>` : ''}
       ${branding.hideKeep
         ? ''
         : `<p class="note">${esc(lbl('labelKeep'))}${
             until ? `<br>${esc(KEEP_UNTIL)} ${esc(until)}.` : ''
           }</p>`}
     </div>
     ${slot === 'bottom' ? promo : ''}
     ${promoBlock}
     <hr class="rule">
     <div class="acts">
       <button type="button" id="saveBtn"${preview ? ' disabled' : ''}>Save as image</button>
       <button type="button" id="shareBtn" class="alt"${preview ? ' disabled' : ''}>Share</button>
     </div>
     <div class="toast" id="toast"></div>
     ${
       preview
         ? ''
         : `<script type="application/json" id="receiptData">${payload.replace(/</g, '\\u003c')}</script>
     <script src="${RECEIPT_SCRIPT_URL}" defer></script>
     <script>
       // Keeps this receipt readable later with no signal. Registered from the
       // receipt page only, and quietly skipped where it is unsupported or
       // blocked — nothing on the page depends on it.
       if ('serviceWorker' in navigator) {
         window.addEventListener('load', function () {
           navigator.serviceWorker.register('/sw.js').catch(function () {});
         });
       }
     </script>`
     }`,
    accent,
    theme,
  );
}

export const messagePage = (title, text) =>
  shell(title, `<div class="msg"><h1 style="font-size:20px;margin:0 0 10px">${esc(title)}</h1><p style="margin:0;color:#6b8296">${esc(text)}</p></div>`);

/**
 * The modern theme.
 *
 * Apple's conventions, applied to a receipt: the system font (real SF Pro on
 * the iPhones most customers tap with — Apple's licence does not permit
 * hosting the font itself), hairline separators rather than dashed rules,
 * generous vertical rhythm, and one large figure for the amount.
 *
 * Tabular numerals do the work monospace used to: prices line up in a
 * proportional font, so the column stays readable without the typewriter look.
 */
const MODERN_CSS = `
  body{background:#f2f2f7}
  .paper{border-radius:18px;
         font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,"Segoe UI",sans-serif;
         font-variant-numeric:tabular-nums;
         -webkit-font-smoothing:antialiased;
         box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 34px rgba(10,31,60,.10)}
  .pad{padding:0 24px}
  .logo{margin:30px auto 16px}
  .shop{font-size:22px;font-weight:600;letter-spacing:-.4px;margin:30px 0 0}
  .meta{font-size:13px;color:#8a8a8e;line-height:1.5;margin:6px 0 0;letter-spacing:-.1px}
  .rule{border-top:1px solid rgba(60,60,67,.12);margin:22px 24px}
  th{font-size:11px;font-weight:600;color:#8a8a8e;letter-spacing:.3px;
     text-transform:uppercase;padding-bottom:10px}
  td{font-size:15px;padding:7px 0;letter-spacing:-.2px}
  td.qty{width:30px;color:#8a8a8e;font-size:14px}
  .balance td{font-size:15px;font-weight:600;padding-top:20px;border-top:1px solid rgba(60,60,67,.12)}
  .balance td:last-child{font-size:28px;font-weight:700;letter-spacing:-1px}
  .vat td{font-size:13px;color:#8a8a8e;padding-top:6px}
  .count{font-size:13px;color:#8a8a8e}
  .code{font-size:15px;font-weight:600;letter-spacing:.4px;margin:12px 0 0}
  .thanks{font-size:12px;font-weight:600;color:#8a8a8e;letter-spacing:.4px;margin:18px 0 0}
  .note{font-size:12px;color:#aeaeb2;line-height:1.45;margin:16px 0 0}
  .promo{margin:18px 24px 0;padding:14px 16px;border-radius:12px;background:#f2f7fb;
         border:0;font-size:14px;line-height:1.45;letter-spacing:-.2px}
  .refund{margin:0 24px 16px;border-radius:12px;padding:12px 14px;font-size:13px;letter-spacing:-.1px}
  .acts{gap:10px;padding:10px 24px 28px}
  .acts button{font-size:16px;font-weight:600;padding:14px 8px;border-radius:12px;letter-spacing:-.2px}
  td.unit{padding-right:12px}
  .promos{margin:20px 24px 0;gap:10px}
  .promoItem{padding:12px 14px;border-radius:14px;background:#f2f2f7;border:0;gap:13px}
  .promoItem .pImg{width:48px;height:48px;border-radius:10px}
  .promoItem strong{font-size:15px;font-weight:600;letter-spacing:-.2px}
  .promoItem .pDetail{font-size:13px;color:#8a8a8e;letter-spacing:-.1px}
`;
