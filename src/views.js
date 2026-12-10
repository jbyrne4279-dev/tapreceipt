import { vatFromGross, headerLinesOf } from './branding.js';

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

  // Mirrors the classic till-receipt layout: centred header, monospace body.
  function draw(logo) {
    var S = 2, W = 380, pad = 26, MONO = 'ui-monospace, Menlo, Consolas, monospace';
    var c = document.createElement('canvas');
    var x = c.getContext('2d');

    function centre(text, y, font, colour) {
      x.font = font; x.fillStyle = colour; x.textAlign = 'center';
      x.fillText(text, W / 2, y); x.textAlign = 'left';
    }
    function rule(y) {
      x.strokeStyle = '#d7e0e8'; x.lineWidth = 1; x.setLineDash([3, 3]);
      x.beginPath(); x.moveTo(pad, y); x.lineTo(W - pad, y); x.stroke(); x.setLineDash([]);
    }

    var logoH = logo ? Math.min(46, logo.height) : 0;
    var headLines = d.header.length;
    var H = 30 + (logo ? logoH + 16 : 0) + 26 + headLines * 15 + 30
          + 20 + Math.max(d.items.length, 1) * 19 + 44 + (d.vat ? 18 : 0)
          + 30 + (d.code ? 22 : 0) + (d.footer ? 22 : 0) + 34;

    c.width = W * S; c.height = H * S;
    x.scale(S, S);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);

    var y = 30;
    if (logo) {
      var lw = logo.width * (logoH / logo.height);
      if (lw > 170) { lw = 170; logoH = logo.height * (170 / logo.width); }
      x.drawImage(logo, (W - lw) / 2, y, lw, logoH);
      y += logoH + 18;
    }
    centre(d.shop, y, '700 19px ' + MONO, d.accent || '#0a1f3c');
    y += 24;
    d.header.forEach(function (line) {
      centre(line, y, '11px ' + MONO, '#5a7183');
      y += 15;
    });

    y += 12; rule(y); y += 18;
    x.font = '10px ' + MONO; x.fillStyle = '#90a4ae';
    x.fillText('QTY  DESCRIPTION', pad, y);
    x.textAlign = 'right'; x.fillText('AMOUNT', W - pad, y); x.textAlign = 'left';
    y += 14;

    x.font = '12px ' + MONO;
    if (d.items.length) {
      d.items.forEach(function (i) {
        x.fillStyle = '#0a1f3c';
        var label = String(i.qty).padStart(2, ' ') + '  ' + i.name;
        if (label.length > 26) label = label.slice(0, 25) + '\\u2026';
        x.fillText(label, pad, y);
        x.textAlign = 'right'; x.fillText(money(i.unitPence * i.qty), W - pad, y); x.textAlign = 'left';
        y += 19;
      });
    } else {
      x.fillStyle = '#6b8296';
      x.fillText('Total only \\u2014 no itemised lines', pad, y);
      y += 19;
    }

    y += 8; rule(y); y += 24;
    x.fillStyle = '#0a1f3c'; x.font = '700 15px ' + MONO;
    x.fillText('BALANCE DUE', pad, y);
    x.textAlign = 'right'; x.fillText(money(d.total), W - pad, y); x.textAlign = 'left';
    y += 20;

    if (d.vat) {
      x.font = '11px ' + MONO; x.fillStyle = '#6b8296';
      x.fillText('Includes VAT at ' + d.vat.rate + '%', pad, y);
      x.textAlign = 'right'; x.fillText(money(d.vat.amount), W - pad, y); x.textAlign = 'left';
      y += 18;
    }

    y += 10; rule(y); y += 20;
    centre('Number of items: ' + d.itemCount, y, '11px ' + MONO, '#5a7183');
    y += 20;
    if (d.code) { centre('Receipt no. ' + d.code, y, '700 12px ' + MONO, '#0a1f3c'); y += 22; }
    if (d.footer) { centre(d.footer.slice(0, 40).toUpperCase(), y, '700 11px ' + MONO, '#5a7183'); }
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

const shell = (title, body, accent = '#1a6fa8') => `<!doctype html>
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
  .logo{max-width:170px;max-height:46px;margin:26px auto 14px;display:block}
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
  .acts{display:flex;gap:9px;padding:6px 22px 24px}
  .acts button{flex:1;font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px;
               font-weight:600;padding:11px 8px;border:0;border-radius:8px;background:${accent};
               color:#fff;cursor:pointer}
  .acts button.alt{background:#eef3f7;color:#3d5a73}
  .acts button:active{opacity:.85}
  .saved{padding:0 22px 22px}
  .saved img{width:100%;border:1px solid #e3eef7;border-radius:6px}
  .saved p{font-family:system-ui,sans-serif;font-size:11.5px;color:#6b8296;margin:8px 0 0}
  .msg{padding:34px 24px;text-align:center;font-family:system-ui,sans-serif}
  .toast{position:fixed;left:50%;transform:translateX(-50%);bottom:26px;background:#0a1f3c;color:#fff;
         padding:10px 18px;border-radius:999px;font-size:14px;opacity:0;transition:opacity .2s;
         pointer-events:none;font-family:system-ui,sans-serif}
  .toast.on{opacity:1}
</style></head><body><div class="paper">${body}</div></body></html>`;

export function receiptPage(r, shopName, branding = {}, { preview = false } = {}) {
  const accent = branding.accentColour || '#1a6fa8';
  const name = shopName ?? r.shopId;

  const when = new Date(r.createdAt).toLocaleString('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London',
  });
  const until = new Date(r.expiresAt).toLocaleDateString('en-GB', { dateStyle: 'medium' });

  // Centred header block, as on a till receipt: who, where, when, VAT number.
  const headerLines = [...headerLinesOf(branding), when]
    .concat(branding.vatNumber ? [`VAT No: ${branding.vatNumber}`] : [])
    .filter(Boolean);

  const logo = branding.logoUrl
    ? `<img class="logo" src="${esc(branding.logoUrl)}" alt="${esc(name)}">`
    : '';

  const itemCount = r.items.reduce((a, i) => a + i.qty, 0);

  const rows = r.items.length
    ? r.items
        .map(
          (i) => `<tr><td class="qty">${esc(i.qty)}</td><td>${esc(i.name)}</td>
                  <td class="r">${money(i.unitPence * i.qty, r.currency)}</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="3" style="color:#6b8296">Total only — no itemised lines</td></tr>`;

  const vat = vatFromGross(r.amountPence, branding.vatRate);
  const vatRow = vat
    ? `<tr class="vat"><td colspan="2">Includes VAT at ${esc(branding.vatRate)}%</td>
       <td class="r">${money(vat, r.currency)}</td></tr>`
    : '';

  let banner = '';
  if (r.refundedPence > 0) {
    banner =
      r.refundedPence >= r.amountPence
        ? `<div class="refund">REFUNDED IN FULL</div>`
        : `<div class="refund partial">PART REFUNDED — ${money(r.refundedPence, r.currency)} OF ${money(r.amountPence, r.currency)}</div>`;
  }

  const promo = branding.promoText
    ? `<div class="promo">${esc(branding.promoText)}${
        branding.promoUrl
          ? ` <a href="${esc(branding.promoUrl)}" target="_blank" rel="noopener noreferrer">More</a>`
          : ''
      }</div>`
    : '';

  const payload = JSON.stringify({
    shop: name,
    header: headerLines,
    code: r.code ?? null,
    accent,
    currency: r.currency,
    items: r.items,
    itemCount,
    total: r.amountPence,
    vat: vat ? { amount: vat, rate: branding.vatRate } : null,
    footer: branding.footerText ?? null,
    logoUrl:
      typeof branding.logoUrl === 'string' && branding.logoUrl.startsWith('/logo/')
        ? branding.logoUrl
        : null,
  });

  return shell(
    'Your receipt',
    `<div class="pad mid">
       ${logo}
       <p class="shop">${esc(name)}</p>
       ${headerLines.length ? `<p class="meta">${headerLines.map(esc).join('<br>')}</p>` : ''}
     </div>
     ${promo}
     <hr class="rule">
     ${banner}
     <div class="pad">
       <table>
         <thead><tr><th colspan="2">QTY  DESCRIPTION</th><th class="r">AMOUNT</th></tr></thead>
         <tbody>
           ${rows}
           <tr class="balance"><td colspan="2">BALANCE DUE</td>
               <td class="r">${money(r.amountPence, r.currency)}</td></tr>
           ${vatRow}
         </tbody>
       </table>
     </div>
     <hr class="rule">
     <div class="pad mid">
       <p class="count">Number of items: ${esc(itemCount)}</p>
       ${r.code ? `<p class="code">Receipt no. ${esc(r.code)}</p>` : ''}
       ${branding.returnsPolicy ? `<p class="note">${esc(branding.returnsPolicy)}</p>` : ''}
       ${branding.footerText ? `<p class="thanks">${esc(branding.footerText.toUpperCase())}</p>` : ''}
       <p class="note">Bookmark this page to keep your receipt.<br>Available until ${esc(until)}.</p>
     </div>
     <hr class="rule">
     <div class="acts">
       <button type="button" id="saveBtn"${preview ? ' disabled' : ''}>Save as image</button>
       <button type="button" id="shareBtn" class="alt"${preview ? ' disabled' : ''}>Share</button>
     </div>
     <div class="saved" id="saved" hidden></div>
     <div class="toast" id="toast"></div>
     ${
       preview
         ? ''
         : `<script type="application/json" id="receiptData">${payload.replace(/</g, '\\u003c')}</script>
     <script>${RECEIPT_SCRIPT}</script>`
     }`,
    accent,
  );
}

export const messagePage = (title, text) =>
  shell(title, `<div class="msg"><h1 style="font-size:20px;margin:0 0 10px">${esc(title)}</h1><p style="margin:0;color:#6b8296">${esc(text)}</p></div>`);
