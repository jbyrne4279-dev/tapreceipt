import QRCode from 'qrcode';
import { headerLinesOf } from './branding.js';

import { esc, BASE_CSS, hIcon, cardUrl, tile } from './ui.js';
import { ALIGNABLE, LABELS, TOGGLES, PROMO_SLOTS, THEMES } from './branding.js';

export const page = (title, shopId, active, body, { demo = false, role = 'owner', group = false } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — TapReceipt</title>
<style>
${BASE_CSS}
  .wrap{max-width:900px;margin:0 auto;padding:22px 16px 72px}
  .cardgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px}
  .nfc{background:#f7fbff;border:1px solid #e3eef7;border-radius:12px;padding:16px;text-align:center}
  .nfc .till{font-weight:700;font-size:15px;margin-bottom:10px}
  .nfc svg{width:150px;height:150px}
  .nfc .url{font-size:11px;color:var(--ink-mute);word-break:break-all;margin-top:10px}
  .badge{display:inline-block;font-size:11px;font-weight:600;letter-spacing:.3px;
         background:var(--purple-tint);color:#5b1578;padding:2px 8px;border-radius:999px;
         margin-left:7px;vertical-align:1px}
  tr.inUse td{background:var(--purple-wash)}
  .promoRow{display:grid;grid-template-columns:1fr 1fr;gap:7px;padding:11px 0;
            border-bottom:1px solid var(--line)}
  .promoRow:last-of-type{border-bottom:0}
  .promoRow input{width:100%;font-size:13.5px}
  .verdict{display:inline-block;font-size:13px;font-weight:600;padding:4px 11px;border-radius:999px}
  .verdict.good{background:#e8f5e9;color:#1b5e20}
  .verdict.warn{background:var(--amber-wash);color:var(--amber-ink)}
  .verdict.bad{background:var(--red-wash);color:var(--red)}
  .alignRow{display:flex;align-items:center;justify-content:space-between;gap:12px;
            padding:9px 0;border-bottom:1px solid var(--line);font-size:14px}
  .alignRow:last-child{border-bottom:0}
  .seg{display:inline-flex;border:1px solid var(--field);border-radius:8px;overflow:hidden;
       flex:0 0 auto}
  .seg label{padding:6px 12px;font-size:13px;cursor:pointer;color:var(--ink-soft);
             border-left:1px solid var(--field)}
  .seg label:first-child{border-left:0}
  .seg label.on{background:var(--blue);color:#fff}
  .seg input{position:absolute;opacity:0;pointer-events:none}
  .checkRow{display:block;font-size:14px;text-transform:none;letter-spacing:0;
            color:var(--ink);margin-bottom:9px;cursor:pointer}
  .checkRow input{margin-right:8px}
  button[disabled]{opacity:.65;cursor:default}
</style></head><body><div class="wrap">
  <h1>${esc(title)}</h1>
  <div class="sub">${esc(shopId)} &middot; <a href="/admin/${encodeURIComponent(shopId)}/logout">Sign out</a></div>
  <nav>
    ${group ? '' : role === 'staff' ? `
      <a href="/admin/${encodeURIComponent(shopId)}/lookup" class="${active === 'lookup' ? 'on' : ''}">Receipt lookup</a>
    ` : `
    <a href="/admin/${encodeURIComponent(shopId)}" class="${active === 'overview' ? 'on' : ''}">Overview</a>
    <a href="/admin/${encodeURIComponent(shopId)}/receipts" class="${active === 'receipts' ? 'on' : ''}">Receipts</a>
    <a href="/admin/${encodeURIComponent(shopId)}/branding" class="${active === 'branding' ? 'on' : ''}">Receipt design</a>
    <a href="/admin/${encodeURIComponent(shopId)}/connections" class="${active === 'connections' ? 'on' : ''}">Connections</a>
    <a href="/admin/${encodeURIComponent(shopId)}/cards" class="${active === 'cards' ? 'on' : ''}">NFC cards</a>
    <a href="/admin/${encodeURIComponent(shopId)}/team" class="${active === 'team' ? 'on' : ''}">Team</a>
    <a href="/admin/${encodeURIComponent(shopId)}/settings" class="${active === 'settings' ? 'on' : ''}">Settings</a>
    <a href="/admin/${encodeURIComponent(shopId)}/lookup" class="${active === 'lookup' ? 'on' : ''}">Lookup</a>
    ${demo || active === 'demo'
      ? `<a href="/admin/${encodeURIComponent(shopId)}/demo" class="${active === 'demo' ? 'on' : ''}">Demo till</a>`
      : ''}
    `}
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

      return `<div class="card acc-green">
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
     <div class="card acc-green"><h2>${hIcon('plug')}Payment connections</h2>
       <p class="hint" style="margin-bottom:0">TapReceipt needs to hear from whatever takes the payment.
       Connect each system you use, then paste its webhook URL into that system's dashboard.
       Secrets are write-only here: once saved they're never shown again.</p>
     </div>
     ${rows}`,
  );
}

/* ----------------------------------------------------------- cards --- */

export async function cardsPage({ shop, mappings, unmapped, cards = [], baseUrl, notice, error }) {
  const tills = [...new Set(mappings.map((m) => m.till_id))].sort();
  const byTill = new Map(cards.map((c) => [c.till_id, c]));

  // One card per till, and the URL carries that card's own id — so replacing a
  // card stops the old one working instead of leaving two live for one till.
  const qrs = await Promise.all(
    tills.map(async (t) => {
      const card = byTill.get(t);
      const url = cardUrl(baseUrl, shop.shopId, t, card);
      const svg = await QRCode.toString(url, { type: 'svg', margin: 1, width: 150 });
      const action = `/admin/${encodeURIComponent(shop.shopId)}/cards/replace`;
      return `<div class="nfc"><div class="till">${esc(t)}</div>${svg}
                <div class="url">${esc(url)}</div>
                <form method="post" action="${action}" style="margin-top:10px"
                      onsubmit="return confirm('Issue a new card for ${esc(t)}? The card currently on that till will stop working as soon as the new one is encoded.')">
                  <input type="hidden" name="tillId" value="${esc(t)}">
                  <button class="ghost" type="submit" style="font-size:13px;padding:6px 12px">Replace card</button>
                </form></div>`;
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
     <div class="card acc-amber"><h2>${hIcon('plug')}New terminals</h2>
       <p class="hint">A terminal shows up here the first time it reports a payment, so you never
       have to hunt for a device ID.</p>
       ${waiting}
     </div>

     <div class="card acc-blue"><h2>${hIcon('card')}Encode your cards</h2>
       <p class="hint">Write this URL to the NFC card for that till, using any NFC writer app.
       The QR code is the same link, so you can test without a card.</p>
       ${qrs.length ? `<div class="cardgrid">${qrs.join('')}</div>` : '<p class="muted" style="margin:0">No tills yet.</p>'}
     </div>

     <div class="card acc-blue"><h2>${hIcon('card')}Linked terminals</h2>
       <table><thead><tr><th>Till</th><th>Provider</th><th>Terminal</th><th></th></tr></thead>
       <tbody>${mapRows}</tbody></table>
     </div>`,
  );
}

/* -------------------------------------------------------- settings --- */

export function settingsPage({ shop, claimWindow, rootDomain = null, notice, error }) {
  return page(
    shop.name,
    shop.shopId,
    'settings',
    `${flash(notice, error)}
     <div class="card acc-blue"><h2>${hIcon('receipt')}Receipt collection window</h2>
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

     <div class="card acc-blue"><h2>${hIcon('cog')}Shop</h2>
       <table><tbody>
         <tr><td class="muted">Name</td><td>${esc(shop.name)}</td></tr>
         <tr><td class="muted">Shop id</td><td><code>${esc(shop.shopId)}</code></td></tr>
       </tbody></table>
     </div>

     ${rootDomain ? `
     <div class="card acc-blue"><h2>${hIcon('card')}Your own web address</h2>
       <p class="hint">When a customer taps a card, their phone shows the web address and nothing
       else &mdash; no shop name, no logo. Your own name there is what makes it look like you
       rather than a stranger's link, and it is the single biggest thing you can do to get more
       people tapping.</p>
       <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/settings/subdomain" class="row">
         <input name="subdomain" value="${esc(shop.subdomain ?? '')}" maxlength="32"
                placeholder="${esc(shop.shopId)}" pattern="[a-z0-9-]{3,32}"
                autocapitalize="none" autocorrect="off" spellcheck="false" style="width:190px">
         <span class="muted">.${esc(rootDomain)}</span>
         <button type="submit">Save</button>
       </form>
       <p class="hint" style="margin:12px 0 0">
         ${shop.subdomain
           ? `Your cards currently point at <code>${esc(shop.subdomain)}.${esc(rootDomain)}</code>.
              Changing this means re-writing every card, so the old address stops working.`
           : 'Until you set one, cards point at the service address.'}</p>
     </div>` : ''}

     <div class="card acc-blue"><h2>${hIcon('shield')}Data retention</h2>
       <p class="hint" style="margin-bottom:0">Receipts are available for 30 days, then deleted
       outright rather than hidden. After that neither you nor the customer can retrieve them,
       which is what the <a href="/privacy">privacy notice</a> promises.</p>
     </div>

     <div class="card acc-red"><h2>${hIcon('shield')}Erase this shop</h2>
       <p class="hint">Deletes the shop, every receipt, your connections, till mappings and logo.
       Customer receipt links stop working immediately. This is the erasure route required under
       UK GDPR, and it cannot be undone.</p>
       <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/erase"
             onsubmit="return confirm('Erase ${esc(shop.name)} and every receipt? This cannot be undone.')">
         <p class="muted" style="margin:0 0 10px">Type the shop id <code>${esc(shop.shopId)}</code> to confirm.</p>
         <div class="row">
           <input name="confirm" placeholder="${esc(shop.shopId)}" autocomplete="off" style="width:220px">
           <button class="danger" type="submit">Erase everything</button>
         </div>
       </form>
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

export function receiptsListPage({ shop, receipts, query }) {
  const rows = receipts.length
    ? receipts
        .map(
          (r) => `<tr>
            <td><a href="/admin/${encodeURIComponent(shop.shopId)}/receipts/${esc(r.id)}"><code>${esc(r.code ?? '—')}</code></a></td>
            <td>${esc(when(r.createdAt))}</td>
            <td>${esc(r.tillId)}</td>
            <td>${esc(r.provider)}</td>
            <td>${money2(r.amountPence, r.currency)}</td>
            <td>${statusCell(r)}</td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="6" class="muted">${query ? 'No receipt with that code.' : 'No receipts yet.'}</td></tr>`;

  return page(
    shop.name,
    shop.shopId,
    'receipts',
    `<div class="card acc-blue"><h2>${hIcon('receipt')}Receipts</h2>
       <p class="hint">Every receipt carries a code the customer can read out. Search for it here.</p>
       <form method="get" class="row" style="margin-bottom:16px">
         <input name="q" value="${esc(query ?? '')}" placeholder="Receipt code, e.g. K7F2-9QX4"
                style="width:240px;font-family:ui-monospace,Menlo,monospace" autocomplete="off">
         <button type="submit">Search</button>
         ${query ? `<a href="/admin/${encodeURIComponent(shop.shopId)}/receipts" class="muted">Clear</a>` : ''}
       </form>
       <table><thead><tr><th>Code</th><th>When</th><th>Till</th><th>Provider</th><th>Amount</th><th>Status</th></tr></thead>
       <tbody>${rows}</tbody></table>
     </div>`,
  );
}

export async function receiptDetailPage({ shop, receipt, baseUrl }) {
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

  const qrSvg = await QRCode.toString(`${baseUrl}/receipt/${receipt.id}`, {
    type: 'svg', margin: 1, width: 180,
  });

  const refundRow =
    r.refundedPence > 0
      ? `<tr><td class="muted">Refunded</td><td>${money2(r.refundedPence, r.currency)} on ${esc(when(r.refundedAt))}</td></tr>`
      : '';

  return page(
    shop.name,
    shop.shopId,
    'receipts',
    `<div class="card acc-blue">
       <h2>${hIcon('receipt')}Receipt</h2>
       <table><tbody>
         <tr><td class="muted" style="width:170px">Receipt no.</td><td><code>${esc(r.code ?? '—')}</code></td></tr>
         <tr><td class="muted">Issued</td><td>${esc(when(r.createdAt))}</td></tr>
         <tr><td class="muted">Till</td><td>${esc(r.tillId)}</td></tr>
         <tr><td class="muted">Provider</td><td>${esc(r.provider)}</td></tr>
         <tr><td class="muted">Status</td><td>${statusCell(r)}</td></tr>
         <tr><td class="muted">Collected</td><td>${r.claimedAt ? esc(when(r.claimedAt)) : '<span class="muted">Not yet</span>'}</td></tr>
         ${refundRow}
         <tr><td class="muted">Available until</td><td>${esc(when(r.expiresAt))}</td></tr>
       </tbody></table>
     </div>

     <div class="card acc-purple"><h2>${hIcon('brush')}What the customer sees</h2>
       <table><tbody>${items}
         <tr><td style="font-weight:700;padding-top:12px">Total</td>
             <td style="text-align:right;font-weight:700;padding-top:12px">${money2(r.amountPence, r.currency)}</td></tr>
       </tbody></table>
       <p class="hint" style="margin:16px 0 0">Customer link:
         <a href="${esc(baseUrl)}/receipt/${esc(r.id)}" target="_blank" rel="noopener">
           <code>${esc(baseUrl)}/receipt/${esc(r.id)}</code></a><br>
         Opening it does not consume anyone's tap.</p>
     </div>

     <div class="card acc-amber"><h2>${hIcon('bolt')}Customer missed the tap?</h2>
       <p class="hint">Show them this code to scan. It opens the same receipt, and works after the
       tap window has closed — so a customer who was too slow at the till still gets their receipt.</p>
       <div class="nfc" style="max-width:220px">${qrSvg}</div>
     </div>

     <p><a href="/admin/${encodeURIComponent(shop.shopId)}/receipts">&larr; All receipts</a></p>`,
  );
}

/* -------------------------------------------------------- branding --- */

export function brandingPage({ shop, branding, previewHtml, notice, error, hasLogo = false, logoSrc = null, styles = [], activeStyle = null }) {
  const v = (k) => esc(branding?.[k] ?? '');
  const headerLines = headerLinesOf(branding ?? {});
  return page(
    shop.name,
    shop.shopId,
    'branding',
    `${flash(notice, error)}
     <div style="display:grid;grid-template-columns:1fr 420px;gap:20px;align-items:start" class="split">
       <div>
         <div class="card acc-purple"><h2>${hIcon('brush')}Saved styles</h2>
           <p class="hint">Keep more than one look — an everyday one and a Christmas one, say — and
           switch between them. Applying a style replaces what customers see straight away.</p>
           ${
             styles.length
               ? `<table><tbody>${styles
                   .map(
                     (st) => `<tr${st.id === activeStyle ? ' class="inUse"' : ''}>
                       <td><strong>${esc(st.name)}</strong>${
                         st.id === activeStyle
                           ? ' <span class="badge">In use</span>'
                           : ''
                       }</td>
                       <td style="text-align:right">
                         <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/branding/styles/${esc(st.id)}/apply" style="display:inline">
                           <button type="submit"${st.id === activeStyle ? ' class="ghost" disabled' : ''}>${
                             st.id === activeStyle ? 'In use' : 'Use this'
                           }</button></form>
                         <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/branding/styles/${esc(st.id)}/delete" style="display:inline"
                               onsubmit="return confirm('Delete the style &quot;${esc(st.name)}&quot;?')">
                           <button class="danger" type="submit">Delete</button></form>
                       </td></tr>`,
                   )
                   .join('')}</tbody></table>`
               : '<p class="muted" style="margin:0">None saved yet. Design one below, then save it with a name.</p>'
           }
           ${
             styles.length && !activeStyle
               ? `<p class="muted" style="margin:12px 0 0">The design below does not match any saved
                  style — it has been edited since. Save it with a name to keep it.</p>`
               : ''
           }
           <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/branding/styles"
                 id="styleForm" class="row" style="margin-top:16px">
             <input name="styleName" placeholder="Christmas" required maxlength="40" style="width:170px">
             <button type="submit">Save current design as…</button>
           </form>
         </div>

         <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/branding" id="brandingForm">
           <div class="card acc-purple"><h2>${hIcon('brush')}Header</h2>
             <p class="hint">What sits at the top of every receipt, like the letterhead on a paper one.</p>
             <label>Logo</label>
             <div id="drop" tabindex="0" role="button"
                  aria-label="Drag a logo here, or click to choose a file"
                  style="border:2px dashed #cfdce6;border-radius:12px;padding:18px;text-align:center;
                         background:#f7fbff;cursor:pointer;margin-bottom:10px">
               <img id="logoPreview" alt=""
                    ${logoSrc ? `src="${esc(logoSrc)}"` : ''}
                    style="max-width:150px;max-height:54px;display:${logoSrc ? 'block' : 'none'};margin:0 auto 10px">
               <div id="dropText" class="muted" style="font-size:13.5px">
                 ${hasLogo ? 'Logo saved. Drag a new one to replace it, or ' : 'Drag a logo here, or '}<span style="color:#1a6fa8;text-decoration:underline">choose a file</span><br>
                 <span style="font-size:12px">PNG, JPEG, GIF or WebP, under 256&nbsp;KB</span>
               </div>
               <input type="file" id="logoFile" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
             </div>
             <input type="hidden" name="logoData" id="logoData">
             <div class="row" style="margin-bottom:12px">
               ${
                 hasLogo
                   ? `<label class="muted" style="text-transform:none;letter-spacing:0;margin:0">
                        <input type="checkbox" name="removeLogo" value="1"> Remove uploaded logo</label>`
                   : ''
               }
               <span id="logoNote" class="muted" style="font-size:12.5px"></span>
             </div>
             <label for="logoScale">Logo size</label>
             <div class="row" style="margin-bottom:14px;gap:12px;flex-wrap:nowrap">
               <span class="muted" aria-hidden="true" style="font-size:11px">Smaller</span>
               <input type="range" id="logoScale" name="logoScale" min="40" max="200" step="5"
                      value="${esc(branding.logoScale ?? 100)}" style="flex:1;min-width:0;padding:0"
                      aria-describedby="logoScaleOut">
               <span class="muted" aria-hidden="true" style="font-size:11px">Bigger</span>
               <output id="logoScaleOut" for="logoScale"
                       style="font-size:12.5px;min-width:42px;text-align:right">${esc(branding.logoScale ?? 100)}%</output>
             </div>
             <label>…or link to one <span class="muted">(https)</span></label>
             <input name="logoUrl" value="${v('logoUrl')}" placeholder="https://yourshop.co.uk/logo.png" style="width:100%;margin-bottom:12px">
             <label>Lines under the name</label>
             <p class="hint" style="margin:0 0 8px">Address, phone, company number, strapline —
             as many lines as you need, shown in this order.</p>
             <div id="headerLines">
               ${
                 (headerLines.length ? headerLines : [''])
                   .map(
                     (line) => `<div class="row headerLineRow" style="margin-bottom:8px">
                       <input name="headerLines" value="${esc(line)}" maxlength="80"
                              placeholder="12 High Street, Leeds LS1 1AA" style="flex:1;min-width:0">
                       <button type="button" class="ghost removeLine" title="Remove this line"
                               aria-label="Remove this line">&times;</button>
                     </div>`,
                   )
                   .join('')
               }
             </div>
             <button type="button" class="ghost" id="addLine" style="margin-bottom:14px">+ Add a line</button>
             <label>Accent colour</label>
             <div class="row">
               <input type="color" id="colourWheel" value="${esc(branding?.accentColour ?? '#1a6fa8')}"
                      aria-label="Pick accent colour"
                      style="width:52px;height:40px;padding:2px;cursor:pointer;border-radius:10px">
               <input name="accentColour" id="colourHex" value="${esc(branding?.accentColour ?? '#1a6fa8')}"
                      placeholder="#1a6fa8" style="width:130px;font-family:ui-monospace,Menlo,monospace">
               <span id="swatches" class="row" style="gap:6px"></span>
             </div>
           </div>

           <input type="hidden" name="layoutForm" value="1">
           <div class="card acc-purple"><h2>${hIcon('brush')}Style</h2>
             <p class="hint">Modern uses your customer's system font — real SF Pro on an iPhone,
             which is what most people tap with. Classic is the paper-till look.</p>
             <div class="seg" style="margin-bottom:4px">
               ${Object.entries(THEMES).map(([value, label]) => {
                 const on = (branding.theme ?? 'modern') === value;
                 return `<label class="${on ? 'on' : ''}">
                   <input type="radio" name="theme" value="${esc(value)}" ${on ? 'checked' : ''}>
                   ${esc(label)}</label>`;
               }).join('')}
             </div>
           </div>

           <div class="card acc-green"><h2>${hIcon('bolt')}Promoted products</h2>
             <p class="hint">Up to three, shown at the bottom of the receipt. Space you can sell to
             a supplier, or use for your own lines. Leave a name blank to drop that row.</p>
             ${[0, 1, 2].map((i) => {
               const pr = (branding.promotions ?? [])[i] ?? {};
               return `<div class="promoRow">
                 <input name="promoItemTitle" value="${esc(pr.title ?? '')}" maxlength="60"
                        placeholder="${i === 0 ? 'Fresh bakery' : 'Name'}">
                 <input name="promoItemDetail" value="${esc(pr.detail ?? '')}" maxlength="80"
                        placeholder="${i === 0 ? 'Baked in store every morning' : 'Detail (optional)'}">
                 <input name="promoItemUrl" value="${esc(pr.url ?? '')}" maxlength="300"
                        placeholder="Link (optional)">
                 <input name="promoItemImage" value="${esc(pr.image ?? '')}" maxlength="300"
                        placeholder="Image URL (optional)">
               </div>`;
             }).join('')}
             <p class="hint" style="margin:4px 0 0">An image is loaded from wherever you point it,
             so that host can see when a receipt was opened. Receipts carry nothing about the
             customer either way, but a supplier's own image server is the one place something
             could be counted.</p>
           </div>

           <div class="card acc-purple"><h2>${hIcon('brush')}Layout</h2>
             <p class="hint">Where each block sits. A receipt is a narrow column on a phone, so
             these are the positions that hold at every screen width.</p>
             ${Object.entries(ALIGNABLE).map(([key, spec]) => `
               <div class="alignRow">
                 <span>${esc(spec.label)}</span>
                 <span class="seg">
                   ${['left', 'centre', 'right'].map((v) => {
                     const on = (branding[key] ?? spec.default) === v;
                     return `<label class="${on ? 'on' : ''}">
                       <input type="radio" name="${esc(key)}" value="${v}" ${on ? 'checked' : ''}>
                       ${v[0].toUpperCase() + v.slice(1)}</label>`;
                   }).join('')}
                 </span>
               </div>`).join('')}
           </div>

           <div class="card acc-purple"><h2>${hIcon('book')}Wording</h2>
             <p class="hint">Every fixed phrase on the receipt. Leave one empty to keep the
             standard wording.</p>
             ${Object.entries(LABELS).map(([key, spec]) => `
               <label for="${esc(key)}">${esc(spec.label)}</label>
               <input id="${esc(key)}" name="${esc(key)}" maxlength="${spec.max}"
                      value="${esc(branding[key] ?? '')}" placeholder="${esc(spec.default)}"
                      style="width:100%;margin-bottom:${spec.hint ? '2px' : '12px'}">
               ${spec.hint ? `<p class="hint" style="margin:0 0 12px">${esc(spec.hint)}</p>` : ''}
             `).join('')}
           </div>

           <div class="card acc-purple"><h2>${hIcon('receipt')}What to show</h2>
             <p class="hint">Anything switched off here is left off the receipt entirely.</p>
             ${Object.entries(TOGGLES).map(([key, spec]) => {
               // A "hide" field is shown when unset; the barcode is shown when set.
               const on = spec.invert === false ? Boolean(branding[key]) : !branding[key];
               return `<label class="checkRow">
                 <input type="checkbox" name="show_${esc(key)}" value="1" ${on ? 'checked' : ''}>
                 ${esc(spec.label)}</label>`;
             }).join('')}
             <p class="hint" style="margin:14px 0 0">The receipt number is how a customer finds a
             sale again, and how you find it in Receipts. Hiding it makes a returns query harder.</p>
           </div>

           <div class="card acc-green"><h2>${hIcon('pound')}VAT</h2>
             <p class="hint">UK prices include VAT, so this is shown as the amount already inside the total.</p>
             <label>VAT rate %</label>
             <input name="vatRate" value="${v('vatRate')}" placeholder="20" style="width:110px;margin-bottom:12px">
             <label>VAT number</label>
             <input name="vatNumber" value="${v('vatNumber')}" maxlength="30" placeholder="GB123456789" style="width:100%">
           </div>

           <div class="card acc-green"><h2>${hIcon('bolt')}Offer</h2>
             <p class="hint">A deal or message — the part of a paper receipt people actually read.</p>
             <label>Offer or message</label>
             <input name="promoText" value="${v('promoText')}" maxlength="200" placeholder="10% off your next visit with this receipt" style="width:100%;margin-bottom:12px">
             <label>Link <span class="muted">(optional)</span></label>
             <input name="promoUrl" value="${v('promoUrl')}" placeholder="https://yourshop.co.uk/offers" style="width:100%">
           
             <label for="promoSlot">Where it sits</label>
             <div class="seg" id="promoSlot" style="margin-bottom:4px">
               ${Object.entries(PROMO_SLOTS).map(([value, label]) => {
                 const on = (branding.promoSlot ?? 'top') === value;
                 return `<label class="${on ? 'on' : ''}">
                   <input type="radio" name="promoSlot" value="${esc(value)}" ${on ? 'checked' : ''}>
                   ${esc(label)}</label>`;
               }).join('')}
             </div>
</div>

           <div class="card acc-purple"><h2>${hIcon('book')}Small print</h2>
             <label>Returns policy</label>
             <input name="returnsPolicy" value="${v('returnsPolicy')}" maxlength="300" placeholder="Returns accepted within 28 days with this receipt." style="width:100%;margin-bottom:12px">
             <label>Thank-you message</label>
             <input name="footerText" value="${v('footerText')}" maxlength="200" placeholder="Thanks for shopping with us." style="width:100%;margin-bottom:16px">
             <button type="submit">Save branding</button>
           </div>
         </form>
       </div>

       <div class="card acc-purple" style="position:sticky;top:16px">
         <h2>${hIcon('brush')}Preview <span id="previewState" class="muted" style="text-transform:none;letter-spacing:0;font-weight:400"></span></h2>
         <p class="hint">A sample sale, shown exactly as a customer would see it. Updates as you
         type — nothing is saved until you press Save branding.</p>
         <iframe srcdoc="${esc(previewHtml)}" style="width:100%;height:560px;border:1px solid #e3eef7;border-radius:10px;background:#eaf4fb"
                 sandbox referrerpolicy="no-referrer" title="Receipt preview"></iframe>
       </div>
     </div>
     <style>@media (max-width:860px){.split{grid-template-columns:1fr !important}}</style>
     <script>
     (function () {
       var MAX = 256 * 1024;
       var OK = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
       var drop = document.getElementById('drop');
       var file = document.getElementById('logoFile');
       var data = document.getElementById('logoData');
       // The highlight is rendered server-side for the initial state; without
       // this it would not move until the page reloaded, so clicking an
       // alignment would look like it had done nothing.
       document.addEventListener('change', function (e) {
         var seg = e.target.closest && e.target.closest('.seg');
         if (!seg) return;
         seg.querySelectorAll('label').forEach(function (l) {
           var input = l.querySelector('input');
           l.classList.toggle('on', Boolean(input && input.checked));
         });
       });

       var scale = document.getElementById('logoScale');
       var scaleOut = document.getElementById('logoScaleOut');
       if (scale && scaleOut) {
         scale.addEventListener('input', function () { scaleOut.textContent = scale.value + '%'; });
       }

       var prev = document.getElementById('logoPreview');
       var note = document.getElementById('logoNote');

       function say(msg, bad) {
         note.textContent = msg || '';
         note.style.color = bad ? '#b3261e' : '#6b8296';
       }

       var take = function (f) {
         if (!f) return;
         if (OK.indexOf(f.type) < 0) return say('That file type is not supported. Use PNG, JPEG, GIF or WebP.', true);
         if (f.size > MAX) return say('That file is ' + Math.round(f.size / 1024) + ' KB. The limit is 256 KB.', true);
         var r = new FileReader();
         r.onload = function () {
           data.value = r.result;          // data: URL; the server re-checks the bytes
           prev.src = r.result;
           prev.style.display = 'block';
           say(f.name + ' ready — save to apply.');
         };
         r.onerror = function () { say('That file could not be read.', true); };
         r.readAsDataURL(f);
       };

       drop.addEventListener('click', function () { file.click(); });
       drop.addEventListener('keydown', function (e) {
         if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); }
       });
       file.addEventListener('change', function () { take(file.files[0]); });
       ['dragenter', 'dragover'].forEach(function (ev) {
         drop.addEventListener(ev, function (e) {
           e.preventDefault(); drop.style.borderColor = '#1a6fa8'; drop.style.background = '#eef7ff';
         });
       });
       ['dragleave', 'drop'].forEach(function (ev) {
         drop.addEventListener(ev, function (e) {
           e.preventDefault(); drop.style.borderColor = '#cfdce6'; drop.style.background = '#f7fbff';
         });
       });
       drop.addEventListener('drop', function (e) {
         if (e.dataTransfer && e.dataTransfer.files) take(e.dataTransfer.files[0]);
       });

       var wheel = document.getElementById('colourWheel');
       var hex = document.getElementById('colourHex');
       wheel.addEventListener('input', function () { hex.value = wheel.value; });
       hex.addEventListener('input', function () {
         if (/^#[0-9a-fA-F]{6}$/.test(hex.value.trim())) wheel.value = hex.value.trim();
       });

       // ---- live preview -------------------------------------------------
       // Re-rendered by the server rather than rebuilt in JS, so the preview
       // and the real receipt can never drift apart.
       var form = document.getElementById('brandingForm');
       var frame = document.querySelector('iframe[title="Receipt preview"]');
       var state = document.getElementById('previewState');
       var timer, inFlight, pending = false;

       function collect() {
         var fd = new FormData(form);
         var params = new URLSearchParams();
         fd.forEach(function (val, key) {
           // The logo can be ~350KB; only send it while one is actually pending.
           if (key === 'logoData' && !val) return;
           params.append(key, val);
         });
         return params;
       }

       function refresh() {
         if (inFlight) { pending = true; return; }
         inFlight = true;
         state.textContent = 'updating…';
         fetch(window.location.pathname + '/preview', {
           method: 'POST',
           headers: { 'content-type': 'application/x-www-form-urlencoded' },
           body: collect(),
         })
           .then(function (r) { return r.ok ? r.text() : Promise.reject(r.status); })
           .then(function (html) { frame.srcdoc = html; state.textContent = ''; })
           .catch(function () { state.textContent = 'preview unavailable'; })
           .then(function () {
             inFlight = false;
             if (pending) { pending = false; refresh(); }
           });
       }

       function scheduleRefresh() {
         clearTimeout(timer);
         timer = setTimeout(refresh, 300);   // debounce typing
       }

       form.addEventListener('input', scheduleRefresh);
       form.addEventListener('change', scheduleRefresh);

       // A dropped logo should show in the preview before it is saved.
       var origTake = take;
       take = function (f) {
         origTake(f);
         setTimeout(scheduleRefresh, 250);
       };
       file.addEventListener('change', function () { setTimeout(scheduleRefresh, 300); });
       drop.addEventListener('drop', function () { setTimeout(scheduleRefresh, 300); });

       // Saving a named style posts the same fields, so copy them across.
       document.getElementById('styleForm').addEventListener('submit', function (e) {
         collect().forEach(function (val, key) {
           if (key === 'styleName') return;
           var h = document.createElement('input');
           h.type = 'hidden'; h.name = key; h.value = val;
           e.target.appendChild(h);
         });
       });

       // ---- header lines -------------------------------------------------
       var linesBox = document.getElementById('headerLines');

       function rowCount() { return linesBox.querySelectorAll('.headerLineRow').length; }

       function syncRemoveButtons() {
         // Keep one row always: removing the last would leave nothing to type in.
         var only = rowCount() <= 1;
         linesBox.querySelectorAll('.removeLine').forEach(function (b) {
           b.style.visibility = only ? 'hidden' : 'visible';
         });
       }

       document.getElementById('addLine').addEventListener('click', function () {
         if (rowCount() >= 8) return;
         var row = linesBox.querySelector('.headerLineRow').cloneNode(true);
         row.querySelector('input').value = '';
         linesBox.appendChild(row);
         row.querySelector('input').focus();
         syncRemoveButtons();
         scheduleRefresh();
       });

       linesBox.addEventListener('click', function (e) {
         if (!e.target.classList.contains('removeLine')) return;
         if (rowCount() <= 1) return;
         e.target.closest('.headerLineRow').remove();
         syncRemoveButtons();
         scheduleRefresh();
       });

       syncRemoveButtons();

       var sw = document.getElementById('swatches');
       ['#1a6fa8', '#0d4f7c', '#2e7d32', '#b3261e', '#7b1fa2', '#ef6c00', '#00838f', '#37474f']
         .forEach(function (c) {
           var b = document.createElement('button');
           b.type = 'button'; b.title = c;
           b.style.cssText = 'width:22px;height:22px;border-radius:50%;border:1px solid rgba(0,0,0,.15);' +
                             'padding:0;cursor:pointer;background:' + c;
           b.addEventListener('click', function () { wheel.value = c; hex.value = c; });
           sw.appendChild(b);
         });
     })();
     </script>`,
  );
}

/* ------------------------------------------------------- team access --- */

export function teamPage({ shop, tokens, log, actor, issued, issuedLabel, error }) {
  const rows = tokens
    .map(
      (t) => `<tr>
        <td><strong>${esc(t.label)}</strong>${t.label === actor ? ' <span class="muted">(you)</span>' : ''}</td>
        <td class="muted">${(t.role ?? 'owner') === 'staff' ? 'Receipt lookup' : 'Everything'}</td>
        <td class="muted">${t.last_used_at ? esc(when(t.last_used_at)) : 'Never used'}</td>
        <td style="text-align:right">
          <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/team/${esc(t.id)}/revoke"
                style="display:inline" onsubmit="return confirm('Revoke access for ${esc(t.label)}?')">
            <button class="danger" type="submit">Revoke</button>
          </form></td>
      </tr>`,
    )
    .join('');

  const logRows = log.length
    ? log
        .map(
          (a) => `<tr><td class="muted">${esc(when(a.at))}</td><td>${esc(a.actor ?? '—')}</td>
                  <td>${esc(a.action)}${
                    a.detail && Object.keys(a.detail).length
                      ? ` <span class="muted">${esc(Object.values(a.detail).join(', '))}</span>`
                      : ''
                  }</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="3" class="muted">Nothing yet.</td></tr>`;

  return page(
    shop.name,
    shop.shopId,
    'team',
    `${flash(null, error)}
     ${
       issued
         ? `<div class="card acc-ok">
              <h2>Access token for ${esc(issuedLabel ?? 'the new person')}</h2>
              <div style="background:#0d2137;color:#7fd4ff;padding:14px 16px;border-radius:9px;
                          font-family:ui-monospace,Menlo,monospace;font-size:15px;word-break:break-all">${esc(issued)}</div>
              <p class="hint" style="margin:10px 0 0">Give this to them now. Only a hash is stored,
              so it cannot be shown again — if it is lost, revoke it and add them afresh.</p>
            </div>`
         : ''
     }

     <div class="card acc-blue"><h2>${hIcon('users')}Who can sign in</h2>
       <p class="hint">Each person gets their own token, so someone leaving means revoking theirs
       rather than changing a password everybody shares. Actions below are recorded against the
       name on the token used.</p>
       <table><thead><tr><th>Name</th><th>Can do</th><th>Last used</th><th></th></tr></thead>
       <tbody>${rows}</tbody></table>
       <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/team" class="row" style="margin-top:16px">
         <input name="label" placeholder="Manager Dan" required maxlength="40" style="width:200px">
         <select name="role">
           <option value="staff">Receipt lookup only</option>
           <option value="owner">Everything</option>
         </select>
         <button type="submit">Add person</button>
       </form>
       <p class="hint" style="margin:12px 0 0">Give till staff <strong>receipt lookup only</strong>.
       They can check a receipt during a return, and nothing else — not the sales list, not the
       settings, not other people's access.</p>
     </div>

     <div class="card acc-blue"><h2>${hIcon('book')}Activity</h2>
       <p class="hint">The last 50 changes made in this dashboard.</p>
       <table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>${logRows}</tbody></table>
     </div>`,
  );
}

/* ---------------------------------------------------------- recovery --- */

export function recoverPage({ shopId, emailConfigured, sent, issued, error }) {
  const body = issued
    ? `<div class="card acc-ok">
         <h2>New access token</h2>
         <div style="background:#0d2137;color:#7fd4ff;padding:14px 16px;border-radius:9px;
                     font-family:ui-monospace,Menlo,monospace;font-size:15px;word-break:break-all">${esc(issued)}</div>
         <p class="hint" style="margin:10px 0 0">Copy it now — it cannot be shown again.</p>
         <p><a href="/admin/${encodeURIComponent(shopId)}/login">Sign in</a></p>
       </div>`
    : sent
      ? `<div class="card acc-blue"><h2>${hIcon('lock')}Check your email</h2>
           <p class="hint" style="margin:0">If that address is on this shop, a link is on its way.
           It lasts an hour and works once.${
             emailConfigured ? '' : ' <strong>Email is not configured on this deployment, so nothing was actually sent.</strong>'
           }</p></div>`
      : `<div class="card acc-blue"><h2>${hIcon('lock')}Lost your access token?</h2>
           <p class="hint">Enter the email address on this shop and we will send a link to issue a
           new one. Tokens are stored only as hashes, so the old one cannot be recovered.</p>
           ${error ? `<div class="err">${esc(error)}</div>` : ''}
           <form method="post" action="/admin/${encodeURIComponent(shopId)}/recover" class="row">
             <input name="email" type="email" required placeholder="you@example.com" style="width:240px">
             <button type="submit">Send link</button>
           </form>
           ${emailConfigured ? '' : '<p class="hint" style="margin:14px 0 0;color:#8a5a00">Email is not configured on this deployment, so the link will be logged rather than sent.</p>'}
         </div>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Recover access — TapReceipt</title>
<style>
${BASE_CSS}
  .wrap{max-width:520px;margin:0 auto;padding:12vh 16px}
  .hint{color:var(--ink-mute);font-size:13.5px}
</style></head><body><div class="wrap">${body}</div></body></html>`;
}

/** Shown when a till already has a terminal and another is being added. */
export function mapConfirmPage({ shopId, provider, deviceRef, tillId, existing }) {
  const list = existing
    .map((e) => `<li><code>${esc(e.deviceRef)}</code> <span class="muted">(${esc(e.provider)})</span></li>`)
    .join('');
  return page('Confirm till mapping', shopId, 'cards',
    `<div class="card acc-amber">
       <h2>${hIcon('bolt')}${esc(tillId)} already has a terminal</h2>
       <p class="hint">Already linked to <strong>${esc(tillId)}</strong>:</p>
       <ul style="margin:0 0 16px;font-size:14px">${list}</ul>
       <p class="hint">If both terminals take payments at the same time, shoppers at this till will
       get each other's receipts — each tap hands over the newest unclaimed sale, and two
       interleaved queues get swapped. That is fine only if one of these terminals is a spare
       that is never used alongside the other.</p>
       <form method="post" action="/admin/${encodeURIComponent(shopId)}/map" class="row">
         <input type="hidden" name="provider" value="${esc(provider)}">
         <input type="hidden" name="deviceRef" value="${esc(deviceRef)}">
         <input type="hidden" name="tillId" value="${esc(tillId)}">
         <input type="hidden" name="confirm" value="yes">
         <button type="submit" class="danger">Link it anyway</button>
         <a href="/admin/${encodeURIComponent(shopId)}/cards"><button type="button" class="ghost">Cancel</button></a>
       </form>
     </div>
     <div class="card acc-blue">
       <h2>${hIcon('card')}Use a different till instead</h2>
       <form method="post" action="/admin/${encodeURIComponent(shopId)}/map" class="row">
         <input type="hidden" name="provider" value="${esc(provider)}">
         <input type="hidden" name="deviceRef" value="${esc(deviceRef)}">
         <input name="tillId" placeholder="till2" required pattern="[A-Za-z0-9_-]{1,60}" style="width:140px">
         <button type="submit">Link to this till</button>
       </form>
     </div>`);
}

/* ----------------------------------------------------- demo till --- */

/** Believable baskets for a demo, so each ring-up is not the same total. */
export const DEMO_BASKETS = [
  { label: 'Meal deal', items: [
    { name: 'Chicken & Bacon Sandwich', unitPence: 325, qty: 1 },
    { name: 'Walkers Cheese & Onion 32.5g', unitPence: 95, qty: 1 },
    { name: 'Coca-Cola 500ml', unitPence: 165, qty: 1 } ] },
  { label: 'Top-up shop', items: [
    { name: 'Semi Skimmed Milk 2 Pint', unitPence: 135, qty: 1 },
    { name: 'Hovis Soft White 800g', unitPence: 140, qty: 1 },
    { name: 'Free Range Eggs 6pk', unitPence: 215, qty: 1 },
    { name: 'Bananas Loose', unitPence: 85, qty: 1 } ] },
  { label: 'Big basket', items: [
    { name: 'Chicken Breast Fillets 650g', unitPence: 549, qty: 1 },
    { name: 'Cathedral City Mature 350g', unitPence: 400, qty: 1 },
    { name: 'Lurpak Slightly Salted 250g', unitPence: 275, qty: 1 },
    { name: 'Andrex Classic Clean 4 Roll', unitPence: 285, qty: 1 },
    { name: 'Napolina Chopped Tomatoes 400g', unitPence: 95, qty: 2 } ] },
  { label: 'Just a paper', items: [
    { name: 'Evening Post', unitPence: 100, qty: 1 } ] },
];

/**
 * A till you can ring up from a phone, for showing the product to someone.
 *
 * The countdown is the point: a tap only finds a sale inside the claim window,
 * so the thing most likely to go wrong in a meeting is ringing up, talking for
 * a minute, then tapping to "no recent receipt". This puts the remaining time
 * on screen where it can be seen.
 */
export function demoTillPage({ shop, tills, windowSeconds, lastSale = null, baseUrl, cards = [] }) {
  const cardFor = (t) => cards.find((c) => c.till_id === t);
  const total = (b) => b.items.reduce((a, i) => a + i.unitPence * i.qty, 0);
  const money = (p) => `£${(p / 100).toFixed(2)}`;

  const tillOptions = tills
    .map((t) => `<option value="${esc(t)}">${esc(t)}</option>`)
    .join('');

  return page('Demo till', shop.shopId, 'demo',
    `${lastSale
      ? `<div class="card acc-ok" id="live">
           <h2>${hIcon('receipt')}Rung up on ${esc(lastSale.tillId)}</h2>
           <p style="font-size:30px;font-weight:700;margin:0 0 4px">${esc(money(lastSale.amountPence))}</p>
           <p class="muted" style="margin:0 0 14px">Tap the card on ${esc(lastSale.tillId)} now.</p>
           <div style="background:var(--line);border-radius:999px;height:8px;overflow:hidden">
             <div id="bar" style="height:100%;width:100%;background:#43a047"></div>
           </div>
           <p class="muted" id="left" style="margin:8px 0 0">&nbsp;</p>
         </div>
         <script>
           (function () {
             var total = ${Number(windowSeconds)} * 1000;
             var rungAt = ${Number(lastSale.at)};
             var bar = document.getElementById('bar');
             var left = document.getElementById('left');
             function tick() {
               var remain = Math.max(0, total - (Date.now() - rungAt));
               bar.style.width = (remain / total * 100) + '%';
               if (remain > 0) {
                 left.textContent = Math.ceil(remain / 1000) + 's left to tap';
                 requestAnimationFrame(tick);
               } else {
                 bar.style.background = '#b3261e';
                 left.textContent = 'Window closed — ring up another.';
               }
             }
             tick();
           }());
         </script>`
      : ''}

     <div class="card acc-blue">
       <h2>${hIcon('card')}Ring up a sale</h2>
       <p class="hint">Files a sale on the till you choose, as a real terminal would.
       You then have ${esc(windowSeconds)} seconds to tap that till's card.</p>
       <form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/demo/sale">
         <p class="row" style="margin:0 0 14px">
           <label for="tillId" class="muted">Till</label>
           <select id="tillId" name="tillId">${tillOptions}</select>
         </p>
         ${DEMO_BASKETS.map((b, i) => `
           <button type="submit" name="basket" value="${i}"
                   style="display:block;width:100%;text-align:left;margin-bottom:8px;padding:14px 16px">
             <strong>${esc(b.label)}</strong>
             <span style="float:right">${esc(money(total(b)))}</span>
           </button>`).join('')}
       </form>
     </div>

     <div class="card acc-amber">
       <h2>${hIcon('bolt')}Before you present</h2>
       <ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.7">
         <li>Sales rung up here are stored as the provider <code>demo</code>, so they
         can be told apart from real ones afterwards.</li>
         <li>The claim window is <strong>${esc(windowSeconds)}s</strong>. Raise it under
         Settings if you want longer to talk between ringing up and tapping.</li>
         <li>One tap per sale. If someone taps twice, the second gets
         "no recent receipt" — that is the protection working, and it demonstrates well.</li>
       </ul>
     </div>

     <div class="card acc-blue">
       <h2>${hIcon('card')}What to write on each card</h2>
       <table><thead><tr><th>Till</th><th>URL</th></tr></thead><tbody>
       ${tills.map((t) => `<tr><td><strong>${esc(t)}</strong></td>
         <td><code>${esc(cardUrl(baseUrl, shop.shopId, t, cardFor(t)))}</code></td></tr>`).join('')}
       </tbody></table>
     </div>`,
    { demo: true });
}

/* ------------------------------------------------- counter lookup --- */

/**
 * What a till assistant needs during a return, and nothing else.
 *
 * Deliberately not the full receipts list: the person at the counter should be
 * able to check the receipt in front of them without being able to read every
 * sale the shop has ever taken, or change anything.
 */
export function lookupPage({ shop, query = '', results = null, role = 'owner', notice }) {
  const money = (p) => `£${(p / 100).toFixed(2)}`;
  const when = (iso) => new Date(iso).toLocaleString('en-GB',
    { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });

  const verdict = (r) => {
    if (r.refundedPence >= r.amountPence && r.refundedPence > 0) {
      return `<span class="verdict bad">Already refunded in full</span>`;
    }
    if (r.refundedPence > 0) {
      return `<span class="verdict warn">Part refunded — ${esc(money(r.refundedPence))} of ${esc(money(r.amountPence))}</span>`;
    }
    return `<span class="verdict good">Valid — not refunded</span>`;
  };

  const body = results === null
    ? ''
    : results.length === 0
      ? `<div class="card acc-red">
           <h2>${hIcon('shield')}No receipt with that number</h2>
           <p class="muted" style="margin:0">Check the number on the customer's receipt. It is
           eight characters with a dash in the middle, like <code>8K4M-PQ2T</code>. If it still
           does not match, the receipt is not from this shop.</p>
         </div>`
      : results.map((r) => `
          <div class="card ${r.refundedPence > 0 ? 'acc-amber' : 'acc-ok'}">
            <h2>${hIcon('receipt')}${esc(r.code ?? 'Receipt')}</h2>
            <p style="margin:0 0 6px">${verdict(r)}</p>
            <p style="font-size:26px;font-weight:700;margin:0 0 2px">${esc(money(r.amountPence))}</p>
            <p class="muted" style="margin:0 0 14px">${esc(when(r.createdAt))} &middot; ${esc(r.tillId)}</p>
            ${r.items?.length
              ? `<table><tbody>${r.items.map((i) => `<tr>
                   <td style="width:34px">${esc(i.qty)}</td><td>${esc(i.name)}</td>
                   <td style="text-align:right">${esc(money(i.unitPence * i.qty))}</td></tr>`).join('')}
                 </tbody></table>`
              : '<p class="muted" style="margin:0">This sale has no itemised lines — the total only.</p>'}
          </div>`).join('');

  return page('Receipt lookup', shop.shopId, 'lookup',
    `${notice ? `<div class="ok">${esc(notice)}</div>` : ''}
     <div class="card acc-blue">
       <h2>${hIcon('question')}Check a receipt</h2>
       <p class="hint">For returns. Type the number printed on the customer's receipt.</p>
       <form method="get" class="row">
         <input name="q" value="${esc(query)}" maxlength="20" autofocus
                autocapitalize="characters" autocorrect="off" spellcheck="false"
                placeholder="8K4M-PQ2T" style="flex:1;min-width:150px;font-size:17px;
                letter-spacing:1px;text-transform:uppercase">
         <button type="submit">Check</button>
       </form>
     </div>
     ${body}`,
    { role });
}

/* ------------------------------------------------------ group view --- */

/**
 * Every branch on one page.
 *
 * Sorted by takings rather than alphabetically: the question head office opens
 * this to answer is which branches are doing well, and a name sort buries that.
 * Collection rate is the figure that is actually comparable between branches —
 * takings mostly tell you which shop is biggest.
 */
export function groupPage({ group, rows, notice }) {
  const money = (p) => `£${(p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`;
  const totals = rows.reduce((a, r) => ({
    count: a.count + r.count, claimed: a.claimed + r.claimed, totalPence: a.totalPence + r.totalPence,
  }), { count: 0, claimed: 0, totalPence: 0 });
  const groupRate = totals.count ? Math.round((totals.claimed / totals.count) * 100) : null;

  const best = rows.filter((r) => r.rate !== null).sort((a, b) => b.rate - a.rate)[0];
  const worst = rows.filter((r) => r.rate !== null).sort((a, b) => a.rate - b.rate)[0];

  const body = rows.length
    ? `<table>
         <thead><tr><th>Branch</th><th style="text-align:right">Receipts</th>
           <th style="text-align:right">Collected</th><th style="text-align:right">Value</th><th></th></tr></thead>
         <tbody>${rows.map((r) => `<tr>
           <td><strong>${esc(r.name)}</strong></td>
           <td style="text-align:right">${esc(r.count)}</td>
           <td style="text-align:right">${r.rate === null ? '<span class="muted">—</span>'
             : `${esc(r.rate)}%`}</td>
           <td style="text-align:right">${esc(money(r.totalPence))}</td>
           <td style="text-align:right">
             <a href="/admin/${encodeURIComponent(r.shopId)}"><button class="ghost"
                style="font-size:13px;padding:6px 12px">Open</button></a></td>
         </tr>`).join('')}</tbody>
       </table>`
    : `<p class="muted" style="margin:0">No branches in this group yet.</p>`;

  return page(`${group.name} — head office`, '', 'group',
    `${notice ? `<div class="ok">${esc(notice)}</div>` : ''}
     <div class="card acc-blue">
       <h2>${hIcon('chart')}Last 30 days across ${esc(rows.length)} ${rows.length === 1 ? 'branch' : 'branches'}</h2>
       <div class="tiles">
         ${tile('receipt', totals.count, 'Receipts issued', 'blue')}
         ${tile('pound', money(totals.totalPence), 'Value covered', 'green')}
         ${tile('chart', groupRate === null ? '—' : `${groupRate}%`, 'Collected', 'purple')}
       </div>
     </div>

     <div class="card acc-blue">
       <h2>${hIcon('card')}Branches</h2>
       <p class="hint">Sorted by takings. Collection rate is the figure worth comparing — takings
       mostly tell you which branch is biggest.</p>
       ${body}
       ${best && worst && best.shopId !== worst.shopId && best.rate - worst.rate >= 10
         ? `<p class="hint" style="margin:14px 0 0"><strong>${esc(best.name)}</strong> collects
            ${esc(best.rate - worst.rate)} points more of its receipts than
            <strong>${esc(worst.name)}</strong>. Usually that is where the card sits on the counter,
            or whether staff mention it.</p>`
         : ''}
     </div>`,
    { group: true });
}
