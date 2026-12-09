import { vatFromGross } from './branding.js';

/**
 * Share and save-as-image, drawn on a canvas rather than screenshotting the DOM,
 * so there is no third-party library and the output is deterministic.
 *
 * Platform reality, which the copy reflects rather than hides: a web page cannot
 * write to the photo library itself. On Android a download lands in the gallery;
 * on iOS it lands in Files, so the image is also shown inline for a long-press
 * "Add to Photos", which is the only route Safari gives.
 */
const RECEIPT_SCRIPT = `
(function () {
  var d = JSON.parse(document.getElementById('receiptData').textContent);
  var toastEl = document.getElementById('toast');
  var t;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(t);
    t = setTimeout(function () { toastEl.classList.remove('on'); }, 2600);
  }

  function money(p) {
    try {
      return new Intl.NumberFormat('en-GB', { style: 'currency', currency: d.currency || 'GBP' }).format(p / 100);
    } catch (e) { return (p / 100).toFixed(2); }
  }

  function loadLogo() {
    return new Promise(function (resolve) {
      if (!d.logoUrl) return resolve(null);
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = d.logoUrl;   // same-origin only, so the canvas is never tainted
    });
  }

  function draw(logo) {
    var S = 2, W = 420;
    var pad = 24, headH = logo ? 128 : 96;
    var rowH = 30;
    var bodyH = pad + d.items.length * rowH + 52 + (d.vat ? 26 : 0);
    var footH = d.code ? 64 : 40;
    var H = headH + bodyH + footH + (d.footer ? 24 : 0);

    var c = document.createElement('canvas');
    c.width = W * S; c.height = H * S;
    var x = c.getContext('2d');
    x.scale(S, S);
    x.textBaseline = 'alphabetic';

    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
    x.fillStyle = d.accent || '#1a6fa8'; x.fillRect(0, 0, W, headH);

    var y = 38;
    if (logo) {
      var lw = Math.min(140, logo.width), scale = lw / logo.width;
      var lh = Math.min(44, logo.height * scale);
      x.drawImage(logo, pad, 22, logo.width * (lh / logo.height), lh);
      y = 22 + lh + 32;
    }
    x.fillStyle = '#ffffff';
    x.font = '700 19px system-ui, -apple-system, Segoe UI, sans-serif';
    x.fillText(d.shop, pad, y);
    x.font = '13px system-ui, -apple-system, Segoe UI, sans-serif';
    x.globalAlpha = 0.85;
    x.fillText(d.when, pad, y + 20);
    x.globalAlpha = 1;

    var ry = headH + pad + 6;
    x.font = '14px system-ui, -apple-system, Segoe UI, sans-serif';
    d.items.forEach(function (i) {
      x.fillStyle = '#0a1f3c';
      var label = (i.qty > 1 ? i.qty + ' \\u00d7 ' : '') + i.name;
      if (label.length > 30) label = label.slice(0, 29) + '\\u2026';
      x.fillText(label, pad, ry);
      x.textAlign = 'right';
      x.fillText(money(i.unitPence * i.qty), W - pad, ry);
      x.textAlign = 'left';
      x.strokeStyle = '#eef3f7'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(pad, ry + 9); x.lineTo(W - pad, ry + 9); x.stroke();
      ry += rowH;
    });
    if (!d.items.length) {
      x.fillStyle = '#6b8296';
      x.fillText('Total only \\u2014 no itemised lines', pad, ry);
      ry += rowH;
    }

    ry += 14;
    x.fillStyle = '#0a1f3c';
    x.font = '700 19px system-ui, -apple-system, Segoe UI, sans-serif';
    x.fillText('Total', pad, ry);
    x.textAlign = 'right'; x.fillText(money(d.total), W - pad, ry); x.textAlign = 'left';

    if (d.vat) {
      ry += 22;
      x.fillStyle = '#6b8296';
      x.font = '12px system-ui, -apple-system, Segoe UI, sans-serif';
      x.fillText('Includes VAT at ' + d.vat.rate + '%', pad, ry);
      x.textAlign = 'right'; x.fillText(money(d.vat.amount), W - pad, ry); x.textAlign = 'left';
    }

    ry += 34;
    if (d.code) {
      x.fillStyle = '#6b8296';
      x.font = '12px system-ui, -apple-system, Segoe UI, sans-serif';
      x.fillText('Receipt no.', pad, ry);
      x.fillStyle = '#0a1f3c';
      x.font = '700 13px ui-monospace, Menlo, monospace';
      x.fillText(d.code, pad + 72, ry);
      ry += 22;
    }
    if (d.footer) {
      x.fillStyle = '#6b8296';
      x.font = '12px system-ui, -apple-system, Segoe UI, sans-serif';
      x.fillText(d.footer.slice(0, 48), pad, ry);
    }
    return c;
  }

  function fileName() {
    return 'receipt-' + (d.code ? d.code.replace('-', '') : 'tapreceipt') + '.png';
  }

  document.getElementById('saveBtn').addEventListener('click', function () {
    loadLogo().then(function (logo) {
      var canvas;
      try { canvas = draw(logo); } catch (e) { return toast('Could not create the image.'); }
      canvas.toBlob(function (blob) {
        if (!blob) return toast('Could not create the image.');
        var url = URL.createObjectURL(blob);

        var a = document.createElement('a');
        a.href = url; a.download = fileName();
        document.body.appendChild(a); a.click(); a.remove();

        // iOS puts that download in Files, not Photos, and gives no API to
        // change it — so offer the one route that does work there.
        var box = document.getElementById('saved');
        box.hidden = false;
        box.innerHTML = '';
        var img = new Image();
        img.src = url; img.alt = 'Your receipt';
        var p = document.createElement('p');
        p.textContent = 'Saved. On iPhone, press and hold the image above and choose Add to Photos.';
        box.appendChild(img); box.appendChild(p);
        box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        toast('Image created.');
      }, 'image/png');
    });
  });

  document.getElementById('shareBtn').addEventListener('click', function () {
    var payload = { title: d.shop + ' receipt', text: d.shop + ' \\u2014 ' + money(d.total), url: location.href };
    if (navigator.share) {
      navigator.share(payload).catch(function (err) {
        if (err && err.name === 'AbortError') return;   // the user closed the sheet
        copyLink();
      });
    } else {
      copyLink();
    }
  });

  function copyLink() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(location.href)
        .then(function () { toast('Link copied.'); })
        .catch(function () { toast('Copy the link from your address bar.'); });
    } else {
      toast('Copy the link from your address bar.');
    }
  }
})();
`;

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const money = (pence, currency = 'GBP') =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(pence / 100);

const page = (title, body, accent = '#1a6fa8') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#eaf4fb;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#0a1f3c;display:flex;justify-content:center;padding:24px 16px}
  .card{background:#fff;width:100%;max-width:420px;border-radius:16px;box-shadow:0 8px 30px rgba(13,79,124,.12);overflow:hidden}
  .head{background:${accent};color:#fff;padding:20px 24px}
  .head h1{margin:0;font-size:18px}.head p{margin:4px 0 0;opacity:.8;font-size:13px}
  .body{padding:20px 24px}
  table{width:100%;border-collapse:collapse;font-size:15px}
  td{padding:8px 0;border-bottom:1px solid #eef3f7}td.r{text-align:right;white-space:nowrap}
  .total td{border:0;font-weight:700;font-size:18px;padding-top:14px}
  .foot{padding:14px 24px 20px;font-size:12px;color:#6b8296}
  .msg{padding:32px 24px;text-align:center}
  .refund{margin:0 24px 16px;padding:11px 14px;border-radius:9px;background:#fdecea;color:#b3261e;
          font-size:14px;font-weight:600}
  .refund.partial{background:#fff6e5;color:#8a5a00}
  .logo{max-width:150px;max-height:54px;margin-bottom:10px;display:block}
  .head .meta{margin:3px 0 0;opacity:.85;font-size:12px}
  .promo{margin:0 24px 16px;padding:12px 15px;border-radius:9px;background:#eef7ff;
         border-left:4px solid ${accent};font-size:14px}
  .promo a{color:${accent};font-weight:600}
  .vat td{border:0;padding:3px 0;font-size:13px;color:#6b8296}
  .policy{padding:0 24px 8px;font-size:12px;color:#6b8296;line-height:1.5}
  .code{padding:0 24px 4px;font-size:12px;color:#6b8296}
  .code b{font-family:ui-monospace,Menlo,monospace;letter-spacing:1px;color:#0a1f3c;font-size:13px}
  .acts{display:flex;gap:10px;padding:4px 24px 22px}
  .acts button{flex:1;font:inherit;font-size:14px;font-weight:600;padding:11px 10px;border:0;
               border-radius:10px;background:${accent};color:#fff;cursor:pointer}
  .acts button.alt{background:#eef3f7;color:#3d5a73}
  .acts button:active{opacity:.85}
  .toast{position:fixed;left:50%;transform:translateX(-50%);bottom:26px;background:#0a1f3c;color:#fff;
         padding:10px 18px;border-radius:999px;font-size:14px;opacity:0;transition:opacity .2s;pointer-events:none}
  .toast.on{opacity:1}
  .saved{padding:0 24px 22px}
  .saved img{width:100%;border:1px solid #e3eef7;border-radius:10px}
  .saved p{font-size:12px;color:#6b8296;margin:8px 0 0}
</style></head><body><div class="card">${body}</div></body></html>`;

export function receiptPage(r, shopName, branding = {}) {
  const accent = branding.accentColour || '#1a6fa8';
  const when = new Date(r.createdAt).toLocaleString('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London',
  });
  const rows = r.items
    .map((i) => `<tr><td>${i.qty > 1 ? `${i.qty} × ` : ''}${esc(i.name)}</td><td class="r">${money(i.unitPence * i.qty, r.currency)}</td></tr>`)
    .join('');
  const until = new Date(r.expiresAt).toLocaleDateString('en-GB', { dateStyle: 'medium' });

  // A refunded receipt that still reads like a normal sale is worse than no receipt.
  let banner = '';
  if (r.refundedPence > 0) {
    const full = r.refundedPence >= r.amountPence;
    banner = full
      ? `<div class="refund">Refunded in full</div>`
      : `<div class="refund partial">Partially refunded &mdash; ${money(r.refundedPence, r.currency)} of ${money(r.amountPence, r.currency)}</div>`;
  }

  // Every value below is shop-supplied: escaped here, validated in branding.js.
  const logo = branding.logoUrl
    ? `<img class="logo" src="${esc(branding.logoUrl)}" alt="${esc(shopName ?? '')}">`
    : '';
  const headerMeta = [branding.headerLine, branding.phone]
    .filter(Boolean)
    .map((t) => `<p class="meta">${esc(t)}</p>`)
    .join('');

  const vat = vatFromGross(r.amountPence, branding.vatRate);
  const vatRows = vat
    ? `<tr class="vat"><td>Includes VAT at ${esc(branding.vatRate)}%</td>
         <td class="r">${money(vat, r.currency)}</td></tr>
       ${branding.vatNumber ? `<tr class="vat"><td>VAT no. ${esc(branding.vatNumber)}</td><td></td></tr>` : ''}`
    : '';

  const promo = branding.promoText
    ? `<div class="promo">${esc(branding.promoText)}${
        branding.promoUrl
          ? ` <a href="${esc(branding.promoUrl)}" target="_blank" rel="noopener noreferrer">More</a>`
          : ''
      }</div>`
    : '';

  const policy = branding.returnsPolicy
    ? `<div class="policy">${esc(branding.returnsPolicy)}</div>`
    : '';

  const thanks = branding.footerText ? `${esc(branding.footerText)}<br>` : '';

  const codeLine = r.code ? `<div class="code">Receipt no. <b>${esc(r.code)}</b></div>` : '';

  // Data the canvas renderer needs, as JSON rather than interpolated into script.
  const payload = JSON.stringify({
    shop: shopName ?? r.shopId,
    when,
    code: r.code ?? null,
    accent,
    currency: r.currency,
    items: r.items,
    total: r.amountPence,
    vat: vat ? { amount: vat, rate: branding.vatRate } : null,
    footer: branding.footerText ?? null,
    logoUrl: typeof branding.logoUrl === 'string' && branding.logoUrl.startsWith('/logo/')
      ? branding.logoUrl
      : null,
  });

  return page('Your receipt', `
    <div class="head">${logo}<h1>${esc(shopName ?? r.shopId)}</h1><p>${esc(when)}</p>${headerMeta}</div>
    ${banner}
    ${promo}
    <div class="body"><table>${rows}
      <tr class="total"><td>Total</td><td class="r">${money(r.amountPence, r.currency)}</td></tr>
      ${vatRows}</table></div>
    ${policy}
    ${codeLine}
    <div class="foot">${thanks}Bookmark this page to keep your receipt. Available until ${esc(until)}.</div>
    <div class="acts">
      <button type="button" id="saveBtn">Save as image</button>
      <button type="button" id="shareBtn" class="alt">Share</button>
    </div>
    <div class="saved" id="saved" hidden></div>
    <div class="toast" id="toast"></div>
    <script type="application/json" id="receiptData">${payload.replace(/</g, '\\u003c')}</script>
    <script>${RECEIPT_SCRIPT}</script>`,
    accent);
}

export const messagePage = (title, text) =>
  page(title, `<div class="msg"><h1>${esc(title)}</h1><p>${esc(text)}</p></div>`);
