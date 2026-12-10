import { esc, money, BASE_CSS, hIcon, tile, cardUrl } from './ui.js';

const shell = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)} — TapReceipt</title>
<style>
${BASE_CSS}
  .spark{display:flex;align-items:flex-end;gap:2px;height:72px;margin-top:6px}
  .spark .bar{flex:1;background:#1a6fa8;border-radius:4px 4px 0 0;min-height:2px;
              transition:background .12s}
  .spark .bar.zero{background:#dde7ef}
  .spark .bar:hover{background:#0d4f7c}
  .sparkAxis{display:flex;justify-content:space-between;font-size:10.5px;
             color:var(--ink-faint);margin-top:7px}
  .wrap{max-width:860px;margin:0 auto;padding:24px 16px 64px}
  .login{max-width:380px;margin:12vh auto}
  .hero{display:flex;gap:26px;align-items:center;flex-wrap:wrap}
  .ring{position:relative;width:132px;height:132px;flex:0 0 auto}
  .ring svg{transform:rotate(-90deg)}
  .ring .mid{position:absolute;inset:0;display:flex;flex-direction:column;
             align-items:center;justify-content:center;text-align:center}
  .ring .pct{font-size:30px;font-weight:700;letter-spacing:-.5px;line-height:1}
  .ring .cap{font-size:10px;color:var(--ink-mute);margin-top:3px;letter-spacing:.4px}
  .heroText{min-width:200px;flex:1}
  .heroText h3{margin:0 0 4px;font-size:17px}
  .heroText p{margin:0;color:var(--ink-mute);font-size:13.5px;line-height:1.5}
</style></head><body><div class="wrap">${body}</div></body></html>`;

export const loginPage = (shopId, error) =>
  shell(
    'Sign in',
    `<div class="login"><div class="card acc-blue">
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

export function dashboardPage({ shop, stats, tills, unmapped, providers, receipts, blocks, quietHours, billing, collisions = [], cards = [], coverage = null, daily = [], baseUrl, notice }) {
  const cardByTill = new Map(cards.map((c) => [c.till_id, c]));
  // 11.2bn UK receipts a year produce ~28,000 tonnes of CO2 (Retail Times, 2024),
  // which is ~2.5g per receipt. Shown with its basis so it isn't a magic number.
  const co2Grams = Math.round(stats.count * 2.5);
  const co2 = co2Grams >= 1000 ? `${(co2Grams / 1000).toFixed(1)} kg` : `${co2Grams} g`;

  const tillRows = tills.length
    ? tills
        .map(
          (t) =>
            `<tr><td><strong>${esc(t)}</strong></td><td><code>${esc(
              cardUrl(baseUrl, shop.shopId, t, cardByTill.get(t)),
            )}</code></td></tr>`,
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
     ${notice ? `<div class="card acc-ok">${esc(notice)}</div>` : ''}

     ${
       billing
         ? `<div class="card acc-${billing.tone === 'stop' ? 'red' : 'amber'}">
              <h2>${hIcon('pound')}Subscription</h2><p class="muted" style="margin:0">${esc(billing.text)}</p></div>`
         : ''
     }

     ${
       quietHours !== null && quietHours >= 24
         ? `<div class="card acc-red">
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
         ${tile('receipt', stats.count, 'Receipts issued', 'blue')}
         ${tile('pound', money(stats.totalPence), 'Value covered', 'green')}
         ${tile('leaf', co2, 'CO\u2082 not printed', 'purple')}
       </div>
       <p class="muted" style="margin:14px 0 0">CO&#8322; estimated at 2.5&nbsp;g per receipt, from 28,000 tonnes across 11.2&nbsp;billion UK receipts a year (Retail Times, 2024).</p>
     </div>

     ${sparkCard(daily)}

     ${
       blocks?.length
         ? `<div class="card acc-amber">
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

     ${shop.demoMode
       ? `<div class="card acc-amber">
            <h2>${hIcon('bolt')}Demo mode is on for this shop</h2>
            <p class="muted" style="margin:0 0 12px">Sales can be rung up by hand here, so the
            figures on this page are not all real takings. Turn it off before this shop belongs
            to anyone.</p>
            <a href="/admin/${encodeURIComponent(shop.shopId)}/demo"><button>Open the demo till</button></a>
          </div>`
       : ''}

     ${coverage && coverage.withItems === 0
       ? `<div class="card acc-amber">
            <h2>${hIcon('receipt')}Your receipts show totals only</h2>
            <p class="muted" style="margin-top:0">None of your last ${esc(coverage.total)} sales
            arrived with a list of what was bought, so customers see an amount and nothing else.
            That is normal for a card terminal on its own: the terminal knows what was charged,
            not what was in the basket. To itemise, your till software has to send the lines —
            which ${esc(coverage.providers.join(' and '))} can do by attaching them to the
            payment. Worth raising with whoever set up your till.</p>
          </div>`
       : ''}

     ${collisions.length
       ? `<div class="card acc-red">
            <h2>${hIcon('shield')}Tills are crossed</h2>
            <p class="muted" style="margin-top:0">Two terminals are filing sales on the same till at
            the same time, so shoppers there are getting each other's receipts. Give each terminal
            its own till under NFC cards, then encode a card for the new till.</p>
            <table><thead><tr><th>Till</th><th>Terminals</th><th>Seen</th></tr></thead><tbody>
            ${collisions.map((c) => `<tr>
              <td><strong>${esc(c.till_id)}</strong></td>
              <td><code>${esc(c.device_a)}</code> and <code>${esc(c.device_b)}</code></td>
              <td>${esc(c.seen_count)}&times;</td></tr>`).join('')}
            </tbody></table>
          </div>`
       : ''}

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


