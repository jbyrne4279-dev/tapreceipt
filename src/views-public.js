const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const shell = (title, body, extraCss = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#eaf4fb;color:#0a1f3c;font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.55}
  .wrap{max-width:760px;margin:0 auto;padding:56px 20px 80px}
  .hero h1{font-size:38px;line-height:1.15;margin:0 0 14px;letter-spacing:-.5px}
  .hero p.lead{font-size:18px;color:#3d5a73;margin:0 0 28px}
  .card{background:#fff;border-radius:16px;box-shadow:0 6px 24px rgba(13,79,124,.09);padding:26px 28px;margin:22px 0}
  .card h2{font-size:13px;text-transform:uppercase;letter-spacing:1.2px;color:#1a6fa8;margin:0 0 14px}
  ol{margin:0;padding-left:20px}
  ol li{margin-bottom:10px}
  input{font:inherit;padding:10px 12px;border:1px solid #cfdce6;border-radius:9px;width:100%;margin-bottom:12px;background:#fff}
  label{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.8px;color:#6b8296;margin-bottom:5px}
  button{font:inherit;font-weight:600;padding:12px 24px;border:0;border-radius:9px;background:#1a6fa8;color:#fff;cursor:pointer}
  button:hover{background:#15587f}
  a{color:#1a6fa8}
  code{background:#f2f7fb;padding:3px 7px;border-radius:6px;font-size:13px;word-break:break-all}
  .muted{color:#6b8296;font-size:14px}
  .err{background:#fdecea;color:#b3261e;padding:11px 14px;border-radius:9px;font-size:14px;margin-bottom:16px}
  .token{background:#0d2137;color:#7fd4ff;padding:14px 16px;border-radius:9px;font-family:ui-monospace,Menlo,monospace;
         font-size:15px;word-break:break-all;margin:10px 0 4px}
  .warn{background:#fff6e5;border-left:4px solid #f0a000;padding:12px 16px;border-radius:0 9px 9px 0;font-size:14px}
  ${extraCss}
</style></head><body><div class="wrap">${body}</div></body></html>`;

export const landingPage = () =>
  shell(
    'TapReceipt — digital receipts with one tap',
    `<div class="hero">
      <h1>Digital receipts, without the email address.</h1>
      <p class="lead">A passive NFC card sits on the till. The customer taps it with their phone
      and their receipt opens. No app, no email, no queue.</p>
      <a href="/signup"><button>Set up a shop</button></a>
    </div>

    <div class="card"><h2>How it works</h2>
      <ol>
        <li>Your payment system tells TapReceipt when a payment succeeds.</li>
        <li>The customer taps the card on that till.</li>
        <li>Their receipt opens in the browser, and stays available for 30 days.</li>
      </ol>
    </div>

    <div class="card"><h2>Works with your existing checkout</h2>
      <p class="muted" style="margin:0">Stripe, Square and Adyen are supported directly, and any
      other till system can post to the generic endpoint. One NFC card per till, encoded once,
      with no battery and nothing to maintain.</p>
    </div>

    <p class="muted">Already set up? <a href="/signup">Create another shop</a>, or open your
    dashboard at <code>/admin/your-shop-id</code>.</p>
    <p class="muted" style="margin-top:28px"><a href="/privacy">Privacy</a> &middot;
    <a href="/terms">Terms</a></p>`,
  );

export const signupPage = (error, values = {}) =>
  shell(
    'Set up a shop — TapReceipt',
    `<h1 style="font-size:26px;margin:0 0 6px">Set up a shop</h1>
     <p class="muted" style="margin-top:0">Takes a few seconds. You'll get a dashboard and an access token.</p>
     <div class="card">
       ${error ? `<div class="err">${esc(error)}</div>` : ''}
       <form method="post" action="/signup">
         <label for="name">Shop name</label>
         <input id="name" name="name" required maxlength="80" value="${esc(values.name)}"
                placeholder="Corner Shop">
         <label for="email">Email <span style="text-transform:none">(optional, for recovery)</span></label>
         <input id="email" name="email" type="email" maxlength="120" value="${esc(values.email)}"
                placeholder="you@example.com">
         <button type="submit">Create shop</button>
       </form>
     </div>
     <p class="muted"><a href="/">Back</a></p>`,
  );

export const signupDonePage = ({ shopId, name, token, baseUrl }) =>
  shell(
    'Shop created — TapReceipt',
    `<h1 style="font-size:26px;margin:0 0 6px">${esc(name)} is ready</h1>
     <p class="muted" style="margin-top:0">Shop id <code>${esc(shopId)}</code></p>

     <div class="card">
       <h2>Your access token</h2>
       <div class="token">${esc(token)}</div>
       <div class="warn">Copy this now. Only a hash is stored, so it can't be shown again or recovered.</div>
     </div>

     <div class="card">
       <h2>Next</h2>
       <ol>
         <li>Open your dashboard: <a href="/admin/${encodeURIComponent(shopId)}"><code>${esc(baseUrl)}/admin/${esc(shopId)}</code></a></li>
         <li>Connect a payment provider, then take one test payment.</li>
         <li>The terminal appears on the dashboard. Map it to a till and encode its card.</li>
       </ol>
     </div>`,
  );

/* ---------------------------------------------------- legal pages --- */

const legalShell = (title, body) =>
  shell(
    `${title} — TapReceipt`,
    `<h1 style="font-size:26px;margin:0 0 6px">${esc(title)}</h1>
     <p class="muted" style="margin-top:0">Last updated 9 December 2026</p>
     ${body}
     <p class="muted"><a href="/">Back</a></p>`,
  );

export const privacyPage = ({ retentionDays = 30 } = {}) =>
  legalShell(
    'Privacy',
    `<div class="card"><h2>What a receipt holds</h2>
       <p class="muted" style="margin:0">A TapReceipt receipt holds what the shop's till or payment
       system sent: the items, the amount, the time, and which till it came from. It does not hold
       your name, email, phone number or card number, and TapReceipt never asks you for them. That
       is the point of tapping rather than giving an address.</p>
     </div>

     <div class="card"><h2>How long it is kept</h2>
       <p class="muted" style="margin:0">A receipt is available for ${esc(retentionDays)} days from
       the sale, then deleted. Deleted means removed from the database, not hidden. After that the
       link stops working and the data is gone, including for the shop.</p>
     </div>

     <div class="card"><h2>Who can see it</h2>
       <p class="muted" style="margin:0">A receipt lives at a long random web address. Anyone with
       that address can open it, so treat the link as you would the paper receipt — if you share it,
       you share the purchase. The shop can see its own receipts in its dashboard. TapReceipt does
       not sell data or use it for advertising.</p>
     </div>

     <div class="card"><h2>Your rights</h2>
       <p class="muted" style="margin:0">Under UK GDPR you can ask for a copy of your data, ask for
       it to be corrected, or ask for it to be erased before the ${esc(retentionDays)} days are up.
       A receipt is the shop's record, so ask the shop that issued it — they can delete it from
       their dashboard, and they can erase their entire account and every receipt in it. If a shop
       will not act, contact the ICO at ico.org.uk.</p>
     </div>

     <div class="card"><h2>Cookies</h2>
       <p class="muted" style="margin:0">Opening a receipt sets no cookies and runs no analytics or
       trackers. Shop owners signing into the dashboard get one cookie that keeps them signed in;
       it does nothing else.</p>
     </div>`,
  );

export const termsPage = () =>
  legalShell(
    'Terms',
    `<div class="card"><h2>What this is</h2>
       <p class="muted" style="margin:0">TapReceipt delivers digital receipts on behalf of a shop.
       The shop decides what its receipts say. TapReceipt passes on what its till or payment system
       sends and does not check whether it is right.</p>
     </div>

     <div class="card"><h2>If something is wrong with a purchase</h2>
       <p class="muted" style="margin:0">Refunds, faulty goods and returns are between you and the
       shop. TapReceipt cannot change a receipt, issue a refund or settle a dispute.</p>
     </div>

     <div class="card"><h2>Availability</h2>
       <p class="muted" style="margin:0">Receipts are available for 30 days and the service is
       provided as-is, without a guarantee of uptime. Keep a copy of anything you need — the Save
       as image button on every receipt exists for that.</p>
     </div>

     <div class="card"><h2>For shops</h2>
       <p class="muted" style="margin:0">You are the data controller for your receipts; TapReceipt
       processes them for you. Keep your access token secret: anyone holding it can see your
       receipts and change your settings. You can erase your account and all of its data at any
       time from Settings, and that cannot be undone.</p>
     </div>`,
  );
