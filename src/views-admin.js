const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const money = (pence) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);

const shell = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — TapReceipt</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#eaf4fb;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#0a1f3c}
  .wrap{max-width:860px;margin:0 auto;padding:24px 16px 64px}
  h1{font-size:20px;margin:0 0 2px}
  .sub{color:#6b8296;font-size:13px;margin-bottom:24px}
  .card{background:#fff;border-radius:14px;box-shadow:0 4px 18px rgba(13,79,124,.08);padding:20px 22px;margin-bottom:18px}
  .card h2{font-size:13px;text-transform:uppercase;letter-spacing:1.2px;color:#1a6fa8;margin:0 0 14px}
  .stats{display:flex;gap:28px;flex-wrap:wrap}
  .stat .n{font-size:26px;font-weight:700}
  .stat .l{font-size:12px;color:#6b8296}
  table{width:100%;border-collapse:collapse;font-size:14px}
  td,th{text-align:left;padding:8px 0;border-bottom:1px solid #eef3f7}
  th{font-size:11px;text-transform:uppercase;letter-spacing:.8px;color:#90a4ae;font-weight:600}
  code{background:#f2f7fb;padding:2px 6px;border-radius:5px;font-size:12.5px;word-break:break-all}
  input,select{font:inherit;padding:8px 10px;border:1px solid #cfdce6;border-radius:8px;background:#fff}
  button{font:inherit;padding:8px 16px;border:0;border-radius:8px;background:#1a6fa8;color:#fff;cursor:pointer}
  button:hover{background:#15587f}
  .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .muted{color:#6b8296;font-size:13px}
  .err{background:#fdecea;color:#b3261e;padding:10px 14px;border-radius:8px;font-size:14px;margin-bottom:14px}
  .login{max-width:380px;margin:12vh auto}
  a{color:#1a6fa8}
  nav{display:flex;gap:4px;margin:14px 0 22px;flex-wrap:wrap}
  nav a{padding:8px 15px;border-radius:9px;text-decoration:none;color:#3d5a73;font-size:14px;font-weight:500}
  nav a.on{background:#1a6fa8;color:#fff}
  nav a:hover:not(.on){background:#dceaf5}
</style></head><body><div class="wrap">${body}</div></body></html>`;

export const loginPage = (shopId, error) =>
  shell(
    'Sign in',
    `<div class="login"><div class="card">
      <h2>TapReceipt</h2>
      ${error ? `<div class="err">${esc(error)}</div>` : ''}
      <form method="post" action="/admin/${encodeURIComponent(shopId)}/login">
        <p class="muted" style="margin-top:0">Signing in to <strong>${esc(shopId)}</strong></p>
        <input name="token" type="password" placeholder="Access token" required
               autocomplete="current-password" style="width:100%;margin-bottom:10px">
        <button type="submit" style="width:100%">Sign in</button>
      </form>
      <p class="muted" style="margin:14px 0 0;font-size:13px">
        <a href="/admin/${encodeURIComponent(shopId)}/recover">Lost your token?</a></p>
    </div></div>`,
  );

const timeShort = (iso) =>
  new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
  });

function receiptStatus(r) {
  if (r.refundedPence > 0) {
    return r.refundedPence >= r.amountPence
      ? '<span style="color:#b3261e">Refunded</span>'
      : '<span style="color:#8a5a00">Part refunded</span>';
  }
  return r.claimedAt || r.claimed
    ? '<span style="color:#43a047">Collected</span>'
    : '<span class="muted">Not collected</span>';
}

export function dashboardPage({ shop, stats, tills, unmapped, providers, receipts, blocks, quietHours, billing, baseUrl, notice }) {
  // 11.2bn UK receipts a year produce ~28,000 tonnes of CO2 (Retail Times, 2024),
  // which is ~2.5g per receipt. Shown with its basis so it isn't a magic number.
  const co2Grams = Math.round(stats.count * 2.5);
  const co2 = co2Grams >= 1000 ? `${(co2Grams / 1000).toFixed(1)} kg` : `${co2Grams} g`;

  const tillRows = tills.length
    ? tills
        .map(
          (t) =>
            `<tr><td><strong>${esc(t)}</strong></td><td><code>${esc(baseUrl)}/r/${esc(shop.shopId)}/${esc(t)}</code></td></tr>`,
        )
        .join('')
    : `<tr><td colspan="2" class="muted">No tills yet. Take a test payment and map the device below.</td></tr>`;

  const unmappedBlock = unmapped.length
    ? unmapped
        .map(
          (d) => `<form method="post" action="/admin/${encodeURIComponent(shop.shopId)}/map" class="row" style="margin-bottom:10px">
            <input type="hidden" name="provider" value="${esc(d.provider)}">
            <input type="hidden" name="deviceRef" value="${esc(d.device_ref)}">
            <span class="muted" style="min-width:70px">${esc(d.provider)}</span>
            <code>${esc(d.device_ref)}</code>
            <span class="muted">seen ${esc(d.seen_count)}&times;</span>
            <input name="tillId" placeholder="till1" required pattern="[A-Za-z0-9_-]{1,60}" style="width:110px">
            <button type="submit">Map</button>
          </form>`,
        )
        .join('')
    : `<p class="muted" style="margin:0">Nothing waiting. Devices appear here automatically after a verified payment.</p>`;

  const providerRows = providers.length
    ? providers
        .map(
          (p) =>
            `<tr><td><strong>${esc(p.provider)}</strong></td>
             <td>${p.enabled ? 'Enabled' : 'Disabled'}</td>
             <td><code>${esc(baseUrl)}/webhook/${esc(p.provider)}/${esc(shop.shopId)}</code></td></tr>`,
        )
        .join('')
    : `<tr><td colspan="3" class="muted">No providers configured yet.</td></tr>`;

  return shell(
    shop.name,
    `<h1>${esc(shop.name)}</h1>
     <div class="sub">${esc(shop.shopId)} &middot; <a href="/admin/${encodeURIComponent(shop.shopId)}/logout">Sign out</a></div>
     <nav>
       <a href="/admin/${encodeURIComponent(shop.shopId)}" class="on">Overview</a>
       <a href="/admin/${encodeURIComponent(shop.shopId)}/receipts">Receipts</a>
       <a href="/admin/${encodeURIComponent(shop.shopId)}/branding">Receipt design</a>
       <a href="/admin/${encodeURIComponent(shop.shopId)}/connections">Connections</a>
       <a href="/admin/${encodeURIComponent(shop.shopId)}/cards">NFC cards</a>
       <a href="/admin/${encodeURIComponent(shop.shopId)}/team">Team</a>
       <a href="/admin/${encodeURIComponent(shop.shopId)}/settings">Settings</a>
     </nav>
     ${notice ? `<div class="card" style="border-left:4px solid #43a047">${esc(notice)}</div>` : ''}

     ${
       billing
         ? `<div class="card" style="border-left:4px solid ${billing.tone === 'stop' ? '#b3261e' : '#f0a000'}">
              <h2>Subscription</h2><p class="muted" style="margin:0">${esc(billing.text)}</p></div>`
         : ''
     }

     ${
       quietHours !== null && quietHours >= 24
         ? `<div class="card" style="border-left:4px solid #b3261e">
              <h2>No receipts for ${Math.floor(quietHours / 24)} day${Math.floor(quietHours / 24) === 1 ? '' : 's'}</h2>
              <p class="muted" style="margin:0">Nothing has arrived from your till since then. If you
              have been trading, the connection has probably stopped — check the webhook is still set
              in your payment system or EPOS, on the Connections page.</p>
            </div>`
         : ''
     }

     <div class="card"><h2>Last 30 days</h2>
       <div class="stats">
         <div class="stat"><div class="n">${stats.count}</div><div class="l">Receipts issued</div></div>
         <div class="stat"><div class="n">${stats.claimed}</div><div class="l">Collected by customers</div></div>
         <div class="stat"><div class="n">${money(stats.totalPence)}</div><div class="l">Value covered</div></div>
         <div class="stat"><div class="n">${co2}</div><div class="l">CO&#8322; not printed</div></div>
       </div>
       <p class="muted" style="margin-bottom:0">CO&#8322; estimated at 2.5&nbsp;g per receipt, from 28,000 tonnes across 11.2&nbsp;billion UK receipts a year (Retail Times, 2024).</p>
     </div>

     ${
       blocks?.length
         ? `<div class="card" style="border-left:4px solid #f0a000">
              <h2>Blocked claim attempts</h2>
              <p class="muted" style="margin-top:0">Someone repeatedly tried to open a receipt at a till
              with no recent payment, and was slowed down. A few is normal; a lot on one till is worth a look.</p>
              <table><thead><tr><th>Till</th><th>Blocked</th><th>Last</th></tr></thead><tbody>
              ${blocks
                .map(
                  (b) =>
                    `<tr><td>${esc(b.till_id)}</td><td>${esc(b.blocked_count)}</td><td>${esc(timeShort(b.last_at))}</td></tr>`,
                )
                .join('')}
              </tbody></table>
            </div>`
         : ''
     }

     <div class="card"><h2>Devices waiting to be mapped</h2>${unmappedBlock}</div>

     <div class="card"><h2>Recent receipts</h2>
       <table><thead><tr><th>When</th><th>Till</th><th>Amount</th><th>Status</th></tr></thead><tbody>
       ${
         receipts.length
           ? receipts
               .map(
                 (r) => `<tr>
                   <td><a href="/admin/${encodeURIComponent(shop.shopId)}/receipts/${esc(r.id)}">${esc(timeShort(r.createdAt))}</a></td>
                   <td>${esc(r.tillId)}</td>
                   <td>${money(r.amountPence)}</td>
                   <td>${receiptStatus(r)}</td>
                 </tr>`,
               )
               .join('')
           : `<tr><td colspan="4" class="muted">No receipts yet.</td></tr>`
       }
       </tbody></table>
     </div>

     <div class="card"><h2>Tills &amp; card URLs</h2>
       <table><thead><tr><th>Till</th><th>Encode this on the card</th></tr></thead><tbody>${tillRows}</tbody></table>
     </div>

     <div class="card"><h2>Payment providers</h2>
       <table><thead><tr><th>Provider</th><th>Status</th><th>Webhook URL</th></tr></thead><tbody>${providerRows}</tbody></table>
     </div>`,
  );
}
