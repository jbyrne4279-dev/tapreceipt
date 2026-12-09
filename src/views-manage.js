import QRCode from 'qrcode';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const page = (title, shopId, active, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — TapReceipt</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#eaf4fb;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#0a1f3c}
  .wrap{max-width:900px;margin:0 auto;padding:22px 16px 72px}
  nav{display:flex;gap:4px;margin:14px 0 22px;flex-wrap:wrap}
  nav a{padding:8px 15px;border-radius:9px;text-decoration:none;color:#3d5a73;font-size:14px;font-weight:500}
  nav a.on{background:#1a6fa8;color:#fff}
  nav a:hover:not(.on){background:#dceaf5}
  h1{font-size:20px;margin:0 0 2px}
  .sub{color:#6b8296;font-size:13px}
  .card{background:#fff;border-radius:14px;box-shadow:0 4px 18px rgba(13,79,124,.08);padding:20px 22px;margin-bottom:18px}
  .card h2{font-size:13px;text-transform:uppercase;letter-spacing:1.2px;color:#1a6fa8;margin:0 0 6px}
  .card p.hint{color:#6b8296;font-size:13.5px;margin:0 0 16px}
  table{width:100%;border-collapse:collapse;font-size:14px}
  td,th{text-align:left;padding:10px 0;border-bottom:1px solid #eef3f7;vertical-align:middle}
  th{font-size:11px;text-transform:uppercase;letter-spacing:.8px;color:#90a4ae;font-weight:600}
  code{background:#f2f7fb;padding:3px 7px;border-radius:5px;font-size:12.5px;word-break:break-all}
  input,select{font:inherit;padding:8px 10px;border:1px solid #cfdce6;border-radius:8px;background:#fff}
  button{font:inherit;padding:8px 16px;border:0;border-radius:8px;background:#1a6fa8;color:#fff;cursor:pointer}
  button:hover{background:#15587f}
  button.ghost{background:#eef3f7;color:#3d5a73}
  button.ghost:hover{background:#dce7ef}
  button.danger{background:#fdecea;color:#b3261e}
  button.danger:hover{background:#f9d9d5}
  .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .muted{color:#6b8296;font-size:13px}
  .ok{background:#e8f5e9;color:#1b5e20;padding:11px 15px;border-radius:9px;font-size:14px;margin-bottom:16px}
  .err{background:#fdecea;color:#b3261e;padding:11px 15px;border-radius:9px;font-size:14px;margin-bottom:16px}
  .cardgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px}
  .nfc{background:#f7fbff;border:1px solid #e3eef7;border-radius:12px;padding:16px;text-align:center}
  .nfc .till{font-weight:700;font-size:15px;margin-bottom:10px}
  .nfc svg{width:150px;height:150px}
  .nfc .url{font-size:11px;color:#6b8296;word-break:break-all;margin-top:10px}
  a{color:#1a6fa8}
</style></head><body><div class="wrap">
  <h1>${esc(title)}</h1>
  <div class="sub">${esc(shopId)} &middot; <a href="/admin/${encodeURIComponent(shopId)}/logout">Sign out</a></div>
  <nav>
    <a href="/admin/${encodeURIComponent(shopId)}" class="${active === 'overview' ? 'on' : ''}">Overview</a>
    <a href="/admin/${encodeURIComponent(shopId)}/receipts" class="${active === 'receipts' ? 'on' : ''}">Receipts</a>
    <a href="/admin/${encodeURIComponent(shopId)}/branding" class="${active === 'branding' ? 'on' : ''}">Receipt design</a>
    <a href="/admin/${encodeURIComponent(shopId)}/connections" class="${active === 'connections' ? 'on' : ''}">Connections</a>
    <a href="/admin/${encodeURIComponent(shopId)}/cards" class="${active === 'cards' ? 'on' : ''}">NFC cards</a>
    <a href="/admin/${encodeURIComponent(shopId)}/settings" class="${active === 'settings' ? 'on' : ''}">Settings</a>
  </nav>
  ${body}
</div></body></html>`;

const flash = (notice, error) =>
  `${error ? `<div class="err">${esc(error)}</div>` : ''}${notice ? `<div class="ok">${esc(notice)}</div>` : ''}`;

/* ----------------------------------------------------- connections --- */

export function connectionsPage({ shop, configured, catalogue, baseUrl, notice, error }) {
  const byId = new Map(configured.map((c) => [c.provider, c]));

  const rows = catalogue
    .map((p) => {
      const live = byId.get(p.id);
      const webhook = `${baseUrl}/webhook/${p.id}/${shop.shopId}`;
      const status = live
        ? live.enabled
          ? '<span style="color:#43a047;font-weight:600">Connected</span>'
          : '<span style="color:#8a5a00;font-weight:600">Paused</span>'
        : '<span class="muted">Not connected</span>';

      const actions = live
        ? `<form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/connections/${p.id}/toggle" style="display:inline">
             <button class="ghost" type="submit">${live.enabled ? 'Pause' : 'Resume'}</button></form>
           <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/connections/${p.id}/remove" style="display:inline"
                 onsubmit="return confirm('Disconnect ${esc(p.label)}? Receipts already issued are kept.')">
             <button class="danger" type="submit">Disconnect</button></form>`
        : '';

      const extra = (p.requiredConfig ?? [])
        .filter((k) => k !== 'notificationUrl')
        .map((k) => `<input name="cfg_${esc(k)}" placeholder="${esc(k)}" required style="width:190px">`)
        .join(' ');

      const credInputs = (p.credentials ?? [{ name: 'secret', label: 'Signing secret' }])
        .map(
          (c) =>
            `<input name="cred_${esc(c.name)}" type="password" required autocomplete="off"
                    style="width:230px" placeholder="${esc(live ? `Replace ${c.label.toLowerCase()}` : c.label)}">`,
        )
        .join(' ');

      // Epos Now reports a bare number with no stated unit, so the shop must say
      // which it is. Getting it wrong is a 100x error on every receipt.
      const amountChoice =
        p.id === 'eposnow'
          ? `<label style="display:block;margin:12px 0 4px;font-size:12px;color:#6b8296">Amount format
               <select name="cfg_amountFormat" style="margin-left:8px">
                 <option value="decimal">Decimal — 12.97 means £12.97</option>
                 <option value="minor">Minor units — 1297 means £12.97</option>
               </select></label>
             <p class="hint" style="margin:4px 0 10px;color:#8a5a00">Check this against your first real
             transaction. If it is wrong, every receipt is out by 100x.</p>`
          : '';

      const note = p.authNote
        ? `<p class="hint" style="margin:0 0 12px;color:#8a5a00">${esc(p.authNote)}</p>`
        : '';

      return `<div class="card">
        <div class="row" style="justify-content:space-between">
          <div><strong style="font-size:15px">${esc(p.label)}</strong> &nbsp; ${status}</div>
          <div class="row">${actions}</div>
        </div>
        <p class="hint" style="margin:10px 0 12px">${esc(p.secretLabel)}</p>
        ${note}
        <div class="muted" style="margin-bottom:12px">Webhook URL &mdash; paste this into ${esc(p.label)}:<br>
          <code>${esc(webhook)}</code></div>
        <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/connections/${p.id}">
          ${amountChoice}
          <div class="row">${credInputs} ${extra}
            <button type="submit">${live ? 'Update' : 'Connect'}</button></div>
        </form>
      </div>`;
    })
    .join('');

  return page(
    shop.name,
    shop.shopId,
    'connections',
    `${flash(notice, error)}
     <div class="card"><h2>Payment connections</h2>
       <p class="hint" style="margin-bottom:0">TapReceipt needs to hear from whatever takes the payment.
       Connect each system you use, then paste its webhook URL into that system's dashboard.
       Secrets are write-only here: once saved they're never shown again.</p>
     </div>
     ${rows}`,
  );
}

/* ----------------------------------------------------------- cards --- */

export async function cardsPage({ shop, mappings, unmapped, baseUrl, notice, error }) {
  const tills = [...new Set(mappings.map((m) => m.till_id))].sort();

  const qrs = await Promise.all(
    tills.map(async (t) => {
      const url = `${baseUrl}/r/${shop.shopId}/${t}`;
      const svg = await QRCode.toString(url, { type: 'svg', margin: 1, width: 150 });
      return `<div class="nfc"><div class="till">${esc(t)}</div>${svg}
                <div class="url">${esc(url)}</div></div>`;
    }),
  );

  const mapRows = mappings.length
    ? mappings
        .map(
          (m) => `<tr>
            <td><strong>${esc(m.till_id)}</strong></td>
            <td>${esc(m.provider)}</td>
            <td><code>${esc(m.device_ref)}</code></td>
            <td style="text-align:right">
              <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/cards/unmap" style="display:inline"
                    onsubmit="return confirm('Unlink ${esc(m.device_ref)} from ${esc(m.till_id)}?')">
                <input type="hidden" name="provider" value="${esc(m.provider)}">
                <input type="hidden" name="deviceRef" value="${esc(m.device_ref)}">
                <button class="danger" type="submit">Unlink</button>
              </form></td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="4" class="muted">Nothing linked yet.</td></tr>`;

  const waiting = unmapped.length
    ? unmapped
        .map(
          (d) => `<form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/map" class="row" style="margin-bottom:10px">
            <input type="hidden" name="provider" value="${esc(d.provider)}">
            <input type="hidden" name="deviceRef" value="${esc(d.device_ref)}">
            <span class="muted" style="min-width:66px">${esc(d.provider)}</span>
            <code>${esc(d.device_ref)}</code>
            <span class="muted">seen ${esc(d.seen_count)}&times;</span>
            <input name="tillId" placeholder="till1" required pattern="[A-Za-z0-9_-]{1,60}" style="width:110px">
            <button type="submit">Link to till</button>
          </form>`,
        )
        .join('')
    : `<p class="muted" style="margin:0">Nothing waiting. Take a payment on a new terminal and it appears here.</p>`;

  return page(
    shop.name,
    shop.shopId,
    'cards',
    `${flash(notice, error)}
     <div class="card"><h2>New terminals</h2>
       <p class="hint">A terminal shows up here the first time it reports a payment, so you never
       have to hunt for a device ID.</p>
       ${waiting}
     </div>

     <div class="card"><h2>Encode your cards</h2>
       <p class="hint">Write this URL to the NFC card for that till, using any NFC writer app.
       The QR code is the same link, so you can test without a card.</p>
       ${qrs.length ? `<div class="cardgrid">${qrs.join('')}</div>` : '<p class="muted" style="margin:0">No tills yet.</p>'}
     </div>

     <div class="card"><h2>Linked terminals</h2>
       <table><thead><tr><th>Till</th><th>Provider</th><th>Terminal</th><th></th></tr></thead>
       <tbody>${mapRows}</tbody></table>
     </div>`,
  );
}

/* -------------------------------------------------------- settings --- */

export function settingsPage({ shop, claimWindow, notice, error }) {
  return page(
    shop.name,
    shop.shopId,
    'settings',
    `${flash(notice, error)}
     <div class="card"><h2>Receipt collection window</h2>
       <p class="hint">How long after a payment a customer can still tap for that receipt.
       Shorter is safer: the card URL is printed on the counter, so a long window gives
       someone else more chance to open a receipt that isn't theirs. Most shops should
       leave this alone.</p>
       <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/settings" class="row">
         <input name="claimWindow" type="number" min="10" max="300" value="${esc(claimWindow)}" style="width:110px">
         <span class="muted">seconds (10&ndash;300)</span>
         <button type="submit">Save</button>
       </form>
     </div>

     <div class="card"><h2>Shop</h2>
       <table><tbody>
         <tr><td class="muted">Name</td><td>${esc(shop.name)}</td></tr>
         <tr><td class="muted">Shop id</td><td><code>${esc(shop.shopId)}</code></td></tr>
       </tbody></table>
     </div>`,
  );
}

/* -------------------------------------------------------- receipts --- */

const money2 = (pence, currency = 'GBP') =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(pence / 100);

const when = (iso) =>
  new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
  });

function statusCell(r) {
  if (r.refundedPence > 0) {
    return r.refundedPence >= r.amountPence
      ? '<span style="color:#b3261e">Refunded</span>'
      : '<span style="color:#8a5a00">Part refunded</span>';
  }
  return r.claimedAt
    ? '<span style="color:#43a047">Collected</span>'
    : '<span class="muted">Not collected</span>';
}

export function receiptsListPage({ shop, receipts }) {
  const rows = receipts.length
    ? receipts
        .map(
          (r) => `<tr>
            <td><a href="/admin/${encodeURIComponent(shop.shopId)}/receipts/${esc(r.id)}">${esc(when(r.createdAt))}</a></td>
            <td>${esc(r.tillId)}</td>
            <td>${esc(r.provider)}</td>
            <td>${money2(r.amountPence, r.currency)}</td>
            <td>${statusCell(r)}</td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="5" class="muted">No receipts yet.</td></tr>`;

  return page(
    shop.name,
    shop.shopId,
    'receipts',
    `<div class="card"><h2>Receipts</h2>
       <p class="hint">The last 100. Open one to see exactly what the customer sees.</p>
       <table><thead><tr><th>When</th><th>Till</th><th>Provider</th><th>Amount</th><th>Status</th></tr></thead>
       <tbody>${rows}</tbody></table>
     </div>`,
  );
}

export function receiptDetailPage({ shop, receipt, baseUrl }) {
  const r = receipt;
  const items = r.items.length
    ? r.items
        .map(
          (i) =>
            `<tr><td>${i.qty > 1 ? `${esc(i.qty)} &times; ` : ''}${esc(i.name)}</td>
             <td style="text-align:right">${money2(i.unitPence * i.qty, r.currency)}</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="2" class="muted">No line items — this provider reported only a total.</td></tr>`;

  const refundRow =
    r.refundedPence > 0
      ? `<tr><td class="muted">Refunded</td><td>${money2(r.refundedPence, r.currency)} on ${esc(when(r.refundedAt))}</td></tr>`
      : '';

  return page(
    shop.name,
    shop.shopId,
    'receipts',
    `<div class="card">
       <h2>Receipt</h2>
       <table><tbody>
         <tr><td class="muted" style="width:170px">Issued</td><td>${esc(when(r.createdAt))}</td></tr>
         <tr><td class="muted">Till</td><td>${esc(r.tillId)}</td></tr>
         <tr><td class="muted">Provider</td><td>${esc(r.provider)}</td></tr>
         <tr><td class="muted">Status</td><td>${statusCell(r)}</td></tr>
         <tr><td class="muted">Collected</td><td>${r.claimedAt ? esc(when(r.claimedAt)) : '<span class="muted">Not yet</span>'}</td></tr>
         ${refundRow}
         <tr><td class="muted">Available until</td><td>${esc(when(r.expiresAt))}</td></tr>
       </tbody></table>
     </div>

     <div class="card"><h2>What the customer sees</h2>
       <table><tbody>${items}
         <tr><td style="font-weight:700;padding-top:12px">Total</td>
             <td style="text-align:right;font-weight:700;padding-top:12px">${money2(r.amountPence, r.currency)}</td></tr>
       </tbody></table>
       <p class="hint" style="margin:16px 0 0">Customer link:
         <a href="${esc(baseUrl)}/receipt/${esc(r.id)}" target="_blank" rel="noopener">
           <code>${esc(baseUrl)}/receipt/${esc(r.id)}</code></a><br>
         Opening it does not consume anyone's tap.</p>
     </div>

     <p><a href="/admin/${encodeURIComponent(shop.shopId)}/receipts">&larr; All receipts</a></p>`,
  );
}

/* -------------------------------------------------------- branding --- */

export function brandingPage({ shop, branding, previewHtml, notice, error }) {
  const v = (k) => esc(branding?.[k] ?? '');
  return page(
    shop.name,
    shop.shopId,
    'branding',
    `${flash(notice, error)}
     <div style="display:grid;grid-template-columns:1fr 420px;gap:20px;align-items:start" class="split">
       <div>
         <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/branding">
           <div class="card"><h2>Header</h2>
             <p class="hint">What sits at the top of every receipt, like the letterhead on a paper one.</p>
             <label>Logo URL <span class="muted">(https, optional)</span></label>
             <input name="logoUrl" value="${v('logoUrl')}" placeholder="https://yourshop.co.uk/logo.png" style="width:100%;margin-bottom:12px">
             <label>Address or strapline</label>
             <input name="headerLine" value="${v('headerLine')}" maxlength="80" placeholder="12 High Street, Leeds LS1 1AA" style="width:100%;margin-bottom:12px">
             <label>Phone</label>
             <input name="phone" value="${v('phone')}" maxlength="40" placeholder="0113 496 0000" style="width:100%;margin-bottom:12px">
             <label>Accent colour</label>
             <input name="accentColour" value="${esc(branding?.accentColour ?? '#1a6fa8')}" placeholder="#1a6fa8" style="width:140px">
           </div>

           <div class="card"><h2>VAT</h2>
             <p class="hint">UK prices include VAT, so this is shown as the amount already inside the total.</p>
             <label>VAT rate %</label>
             <input name="vatRate" value="${v('vatRate')}" placeholder="20" style="width:110px;margin-bottom:12px">
             <label>VAT number</label>
             <input name="vatNumber" value="${v('vatNumber')}" maxlength="30" placeholder="GB123456789" style="width:100%">
           </div>

           <div class="card"><h2>Offer</h2>
             <p class="hint">A deal or message shown above the items — the part of a paper receipt people actually read.</p>
             <label>Offer or message</label>
             <input name="promoText" value="${v('promoText')}" maxlength="200" placeholder="10% off your next visit with this receipt" style="width:100%;margin-bottom:12px">
             <label>Link <span class="muted">(optional)</span></label>
             <input name="promoUrl" value="${v('promoUrl')}" placeholder="https://yourshop.co.uk/offers" style="width:100%">
           </div>

           <div class="card"><h2>Small print</h2>
             <label>Returns policy</label>
             <input name="returnsPolicy" value="${v('returnsPolicy')}" maxlength="300" placeholder="Returns accepted within 28 days with this receipt." style="width:100%;margin-bottom:12px">
             <label>Thank-you message</label>
             <input name="footerText" value="${v('footerText')}" maxlength="200" placeholder="Thanks for shopping with us." style="width:100%;margin-bottom:16px">
             <button type="submit">Save branding</button>
           </div>
         </form>
       </div>

       <div class="card" style="position:sticky;top:16px">
         <h2>Preview</h2>
         <p class="hint">A sample sale, shown exactly as a customer would see it.</p>
         <iframe srcdoc="${esc(previewHtml)}" style="width:100%;height:560px;border:1px solid #e3eef7;border-radius:10px;background:#eaf4fb"
                 sandbox referrerpolicy="no-referrer" title="Receipt preview"></iframe>
       </div>
     </div>
     <style>@media (max-width:860px){.split{grid-template-columns:1fr !important}}</style>`,
  );
}
