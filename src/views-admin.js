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

  /* A ring is a meter: one ratio against a limit. Only the collection rate has
     a real denominator, so only it gets one. */
  .hero{display:flex;gap:26px;align-items:center;flex-wrap:wrap}
  .ring{position:relative;width:132px;height:132px;flex:0 0 auto}
  .ring svg{transform:rotate(-90deg)}
  .ring .mid{position:absolute;inset:0;display:flex;flex-direction:column;
             align-items:center;justify-content:center;text-align:center}
  .ring .pct{font-size:30px;font-weight:700;letter-spacing:-.5px;line-height:1}
  .ring .cap{font-size:10px;color:#6b8296;margin-top:3px;letter-spacing:.4px}
  .heroText{min-width:200px;flex:1}
  .heroText h3{margin:0 0 4px;font-size:17px}
  .heroText p{margin:0;color:#6b8296;font-size:13.5px;line-height:1.5}

  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:4px}
  /* Hue carries identity; the icon carries meaning. Numbers stay in text ink so
     they keep their contrast whatever the tile's colour. Validated as a set:
     blue/green/purple clear the CVD and normal-vision separation floors. */
  .tile{border-radius:12px;padding:14px 16px;border:1px solid}
  .tile .ico{width:26px;height:26px;border-radius:8px;display:flex;align-items:center;
             justify-content:center;margin-bottom:9px}
  .tile .n{font-size:23px;font-weight:700;letter-spacing:-.4px;color:#0a1f3c}
  .tile .l{font-size:11.5px;color:#6b8296;margin-top:1px}

  .tile.blue  {background:#f5faff;border-color:#e2eef8}
  .tile.blue   .ico{background:#e2eef8}
  .tile.green {background:#f4faf5;border-color:#dfeee2}
  .tile.green  .ico{background:#dfeee2}
  .tile.purple{background:#faf6fc;border-color:#eee2f4}
  .tile.purple .ico{background:#eee2f4}

  /* Section accents, assigned by what the card is about rather than for variety:
     blue = receipts, green = money, amber = needs action, red = a problem. */
  .card.acc-blue  {border-left:4px solid #1a6fa8}
  .card.acc-green {border-left:4px solid #2e7d32}
  .card.acc-green  h2{color:#2e7d32}
  .card.acc-amber {border-left:4px solid #f0a000}
  .card.acc-amber  h2{color:#a66a00}
  .card.acc-red   {border-left:4px solid #b3261e}
  .card.acc-red    h2{color:#b3261e}
  .card h2 .hIco{vertical-align:-3px;margin-right:7px}

  .spark{display:flex;align-items:flex-end;gap:2px;height:72px;margin-top:6px}
  .spark .bar{flex:1;background:#1a6fa8;border-radius:4px 4px 0 0;min-height:2px;
              transition:background .12s}
  .spark .bar.zero{background:#dde7ef}
  .spark .bar:hover{background:#0d4f7c}
  .sparkAxis{display:flex;justify-content:space-between;font-size:10.5px;
             color:#90a4ae;margin-top:7px}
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

export function dashboardPage({ shop, stats, tills, unmapped, providers, receipts, blocks, quietHours, billing, daily = [], baseUrl, notice }) {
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
              <h2>${hIcon('pound')}Subscription</h2><p class="muted" style="margin:0">${esc(billing.text)}</p></div>`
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

     <div class="card acc-blue"><h2>${hIcon('chart')}Last 30 days</h2>
       ${ring(stats)}
       <div class="tiles">
         ${tile(icons.receipt, stats.count, 'Receipts issued', 'blue')}
         ${tile(icons.pound, money(stats.totalPence), 'Value covered', 'green')}
         ${tile(icons.leaf, co2, 'CO\u2082 not printed', 'purple')}
       </div>
       <p class="muted" style="margin:14px 0 0">CO&#8322; estimated at 2.5&nbsp;g per receipt, from 28,000 tonnes across 11.2&nbsp;billion UK receipts a year (Retail Times, 2024).</p>
     </div>

     ${sparkCard(daily)}

     ${
       blocks?.length
         ? `<div class="card" style="border-left:4px solid #f0a000">
              <h2>${hIcon('shield')}Blocked claim attempts</h2>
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

     <div class="card acc-amber"><h2>${hIcon('plug')}Devices waiting to be mapped</h2>${unmappedBlock}</div>

     <div class="card acc-blue"><h2>${hIcon('receipt')}Recent receipts</h2>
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

     <div class="card acc-blue"><h2>${hIcon('card')}Tills &amp; card URLs</h2>
       <table><thead><tr><th>Till</th><th>Encode this on the card</th></tr></thead><tbody>${tillRows}</tbody></table>
     </div>

     <div class="card acc-green"><h2>${hIcon('plug')}Payment providers</h2>
       <table><thead><tr><th>Provider</th><th>Status</th><th>Webhook URL</th></tr></thead><tbody>${providerRows}</tbody></table>
     </div>`,
  );
}

/* ------------------------------------------------------------ chrome --- */

// Stroke icons, sized to the tile. Inline so there is no icon-font request.
const icons = {
  receipt: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#1a6fa8" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
     <path d="M4 3v18l2.5-1.5L9 21l2.5-1.5L14 21l2.5-1.5L19 21V3H4z"/>
     <path d="M8 8h7M8 12h7"/></svg>`,
  pound: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#2e7d32" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
     <path d="M15 6.5A3.5 3.5 0 0 0 8.5 8v4.5"/><path d="M6.5 12.5h6"/>
     <path d="M6.5 18h11"/><path d="M8.5 12.5V15a3 3 0 0 1-2 3"/></svg>`,
  leaf: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#7b1fa2" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
     <path d="M20 4c0 9-5.5 14-12 14H5c0-8 5-12 11-13 1.5-.3 3-.7 4-1z"/>
     <path d="M5 20c2-5 5-8 9-10"/></svg>`,
};

const tile = (icon, value, label, tone) =>
  `<div class="tile ${tone}"><div class="ico">${icon}</div>
     <div class="n">${esc(value)}</div><div class="l">${esc(label)}</div></div>`;

/**
 * Collection rate as a radial meter — a single ratio against a real limit.
 * The other figures have no denominator, so they stay as plain tiles rather
 * than inventing a target to draw a ring against.
 */
function ring(stats) {
  const pct = stats.count ? Math.round((stats.claimed / stats.count) * 100) : 0;
  const r = 56;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - pct / 100);

  const blurb = !stats.count
    ? 'No receipts yet. This fills in once your till starts sending them.'
    : pct >= 70
      ? 'Most customers are taking their receipt, which is what the card is there for.'
      : pct >= 30
        ? 'Some customers are walking off without tapping. Check the card is visible and within reach at the till.'
        : 'Few customers are tapping. Worth checking the card is where they can see it after paying.';

  return `<div class="hero">
    <div class="ring">
      <svg width="132" height="132" viewBox="0 0 132 132" role="img"
           aria-label="${esc(pct)}% of receipts collected">
        <circle cx="66" cy="66" r="${r}" fill="none" stroke="#e4eff8" stroke-width="11"/>
        <circle cx="66" cy="66" r="${r}" fill="none" stroke="#1a6fa8" stroke-width="11"
                stroke-linecap="round" stroke-dasharray="${circumference.toFixed(1)}"
                stroke-dashoffset="${offset.toFixed(1)}"/>
      </svg>
      <div class="mid"><div class="pct">${esc(pct)}%</div><div class="cap">COLLECTED</div></div>
    </div>
    <div class="heroText">
      <h3>${esc(stats.claimed)} of ${esc(stats.count)} receipts collected</h3>
      <p>${esc(blurb)}</p>
    </div>
  </div>`;
}

/** Receipts per day. Every day is drawn, including zeros. */
function sparkCard(daily) {
  if (!daily.length) return '';
  const max = Math.max(...daily.map((d) => d.count), 1);
  const dayName = (iso) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  const bars = daily
    .map((d) => {
      const h = d.count ? Math.max(4, Math.round((d.count / max) * 100)) : 2;
      return `<div class="bar${d.count ? '' : ' zero'}" style="height:${h}%"
                   title="${esc(dayName(d.date))}: ${esc(d.count)} receipt${d.count === 1 ? '' : 's'}"></div>`;
    })
    .join('');

  const total = daily.reduce((a, d) => a + d.count, 0);
  return `<div class="card acc-blue"><h2>${hIcon('chart')}Receipts per day</h2>
    <p class="muted" style="margin:0 0 4px">Last ${daily.length} days &middot; ${total} in total &middot; busiest day ${max}</p>
    <div class="spark" role="img" aria-label="Receipts issued each day for the last ${daily.length} days">${bars}</div>
    <div class="sparkAxis"><span>${esc(dayName(daily[0].date))}</span><span>${esc(dayName(daily[daily.length - 1].date))}</span></div>
  </div>`;
}

/** Small stroke icon for a section heading, inheriting the heading's colour. */
const headerIcons = {
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  receipt: '<path d="M5 3v18l2.5-1.5L10 21l2.5-1.5L15 21l2.5-1.5L20 21V3H5z"/><path d="M9 8h7M9 12h7"/>',
  plug: '<path d="M9 2v6M15 2v6"/><path d="M6 8h12v3a6 6 0 0 1-12 0V8z"/><path d="M12 17v5"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  shield: '<path d="M12 2l8 4v6c0 5-3.4 8.9-8 10-4.6-1.1-8-5-8-10V6l8-4z"/>',
  pound: '<path d="M16 6.5A3.5 3.5 0 0 0 9 8v4.5"/><path d="M7 12.5h6"/><path d="M7 18h11"/>',
};

const hIcon = (name) =>
  `<svg class="hIco" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
     stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${headerIcons[name] ?? ''}</svg>`;
