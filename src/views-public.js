import { esc, BASE_CSS, hIcon } from './ui.js';

const shell = (title, body, extraCss = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
${BASE_CSS}
  body{line-height:1.55}
  .wrap{max-width:760px;margin:0 auto;padding:56px 20px 80px}
  .topbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:34px}
  .brandmark{font-weight:700;letter-spacing:-.3px;text-decoration:none;color:var(--ink)}
  .topbar nav{margin:0;gap:2px}
  .topbar nav a{font-size:14px}
  .hero h1{font-size:38px;line-height:1.15;margin:0 0 14px;letter-spacing:-.5px}
  .hero p.lead{font-size:18px;color:var(--ink-soft);margin:0 0 28px}
  .card{border-radius:16px;box-shadow:0 6px 24px rgba(13,79,124,.09);padding:26px 28px;margin:22px 0}
  .narrow{max-width:470px;margin:0 auto}
  ol{margin:0;padding-left:20px}
  ol li{margin-bottom:10px}
  input{width:100%;margin-bottom:12px;padding:10px 12px;border-radius:9px}
  label{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.8px;
        color:var(--ink-mute);margin-bottom:5px}
  button{font-weight:600;padding:12px 24px;border-radius:9px}
  .muted{font-size:14px}
  .token{background:#0d2137;color:#7fd4ff;padding:14px 16px;border-radius:9px;
         font-family:ui-monospace,Menlo,monospace;font-size:15px;word-break:break-all;margin:10px 0 4px}
  .qa{border-top:1px solid var(--line);padding-top:15px;margin-top:15px}
  .qa.first{border-top:0;padding-top:0;margin-top:0}
  .qa h3{font-size:15px;margin:0 0 5px}
  .qa p{margin:0;color:var(--ink-mute);font-size:14px}
  ${extraCss}
</style></head><body><div class="wrap">
  <div class="topbar">
    <a class="brandmark" href="/">TapReceipt</a>
    <nav><a href="/support">Support</a><a href="/login">Sign in</a></nav>
  </div>
  ${body}</div></body></html>`;

export const landingPage = () =>
  shell(
    'TapReceipt — digital receipts with one tap',
    `<div class="hero">
      <h1>Digital receipts, without the email address.</h1>
      <p class="lead">A passive NFC card sits on the till. The customer taps it with their phone
      and their receipt opens. No app, no email, no queue.</p>
      <div class="row">
        <a href="/signup"><button>Set up a shop</button></a>
        <a href="/login"><button class="ghost">Sign in</button></a>
      </div>
    </div>

    <div class="card acc-blue"><h2>${hIcon('bolt')}How it works</h2>
      <ol>
        <li>Your payment system tells TapReceipt when a payment succeeds.</li>
        <li>The customer taps the card on that till.</li>
        <li>Their receipt opens in the browser, and stays available for 30 days.</li>
      </ol>
    </div>

    <div class="card acc-green"><h2>${hIcon('plug')}Works with your existing checkout</h2>
      <p class="muted" style="margin:0">Stripe, Square and Adyen are supported directly, and any
      other till system can post to the generic endpoint. One NFC card per till, encoded once,
      with no battery and nothing to maintain.</p>
    </div>

    <p class="muted">Already set up? <a href="/login">Sign in to your shop</a>.</p>
    <p class="muted" style="margin-top:28px"><a href="/support">Support</a> &middot;
    <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a></p>`,
  );

export const signupPage = (error, values = {}) =>
  shell(
    'Set up a shop — TapReceipt',
    `<h1 style="font-size:26px;margin:0 0 6px">Set up a shop</h1>
     <p class="muted" style="margin-top:0">Takes a few seconds. You'll get a dashboard and an access token.</p>
     <div class="card acc-blue">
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

     <div class="card acc-amber">
       <h2>${hIcon('lock')}Your access token</h2>
       <div class="token">${esc(token)}</div>
       <div class="warn">Copy this now. Only a hash is stored, so it can't be shown again or recovered.</div>
     </div>

     <div class="card acc-blue">
       <h2>${hIcon('bolt')}Next</h2>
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
    `<div class="card acc-blue"><h2>${hIcon('receipt')}What a receipt holds</h2>
       <p class="muted" style="margin:0">A TapReceipt receipt holds what the shop's till or payment
       system sent: the items, the amount, the time, and which till it came from. It does not hold
       your name, email, phone number or card number, and TapReceipt never asks you for them. That
       is the point of tapping rather than giving an address.</p>
     </div>

     <div class="card acc-blue"><h2>${hIcon('shield')}How long it is kept</h2>
       <p class="muted" style="margin:0">A receipt is available for ${esc(retentionDays)} days from
       the sale, then deleted. Deleted means removed from the database, not hidden. After that the
       link stops working and the data is gone, including for the shop.</p>
     </div>

     <div class="card acc-blue"><h2>${hIcon('lock')}Who can see it</h2>
       <p class="muted" style="margin:0">A receipt lives at a long random web address. Anyone with
       that address can open it, so treat the link as you would the paper receipt — if you share it,
       you share the purchase. The shop can see its own receipts in its dashboard. TapReceipt does
       not sell data or use it for advertising.</p>
     </div>

     <div class="card acc-blue"><h2>${hIcon('users')}Your rights</h2>
       <p class="muted" style="margin:0">Under UK GDPR you can ask for a copy of your data, ask for
       it to be corrected, or ask for it to be erased before the ${esc(retentionDays)} days are up.
       A receipt is the shop's record, so ask the shop that issued it — they can delete it from
       their dashboard, and they can erase their entire account and every receipt in it. If a shop
       will not act, contact the ICO at ico.org.uk.</p>
     </div>

     <div class="card acc-blue"><h2>${hIcon('shield')}Cookies</h2>
       <p class="muted" style="margin:0">Opening a receipt sets no cookies and runs no analytics or
       trackers. Shop owners signing into the dashboard get one cookie that keeps them signed in;
       it does nothing else.</p>
     </div>`,
  );

export const termsPage = () =>
  legalShell(
    'Terms',
    `<div class="card acc-blue"><h2>${hIcon('book')}What this is</h2>
       <p class="muted" style="margin:0">TapReceipt delivers digital receipts on behalf of a shop.
       The shop decides what its receipts say. TapReceipt passes on what its till or payment system
       sends and does not check whether it is right.</p>
     </div>

     <div class="card acc-amber"><h2>${hIcon('bolt')}If something is wrong with a purchase</h2>
       <p class="muted" style="margin:0">Refunds, faulty goods and returns are between you and the
       shop. TapReceipt cannot change a receipt, issue a refund or settle a dispute.</p>
     </div>

     <div class="card acc-blue"><h2>${hIcon('shield')}Availability</h2>
       <p class="muted" style="margin:0">Receipts are available for 30 days and the service is
       provided as-is, without a guarantee of uptime. Keep a copy of anything you need — the Save
       as image button on every receipt exists for that.</p>
     </div>

     <div class="card acc-green"><h2>${hIcon('users')}For shops</h2>
       <p class="muted" style="margin:0">You are the data controller for your receipts; TapReceipt
       processes them for you. Keep your access token secret: anyone holding it can see your
       receipts and change your settings. You can erase your account and all of its data at any
       time from Settings, and that cannot be undone.</p>
     </div>`,
  );

/* -------------------------------------------------- sign-in portal --- */

/**
 * One front door for every shop. The per-shop page at /admin/:shopId/login
 * still works, but it is only reachable by someone who already knows their id —
 * which, a week after signup, is most people's problem.
 *
 * The error text is deliberately the same whether the shop does not exist, the
 * token is revoked, or it is simply wrong. Saying "no such shop" would turn this
 * page into a way to enumerate every shop on the service.
 */
export const loginPortalPage = ({ error, shopId = '' } = {}) =>
  shell(
    'Sign in — TapReceipt',
    `<div class="narrow">
       <h1 style="font-size:26px;margin:0 0 6px">Sign in</h1>
       <p class="muted" style="margin-top:0">Your shop id is in the web address of your
       dashboard, and on the email you got when you signed up.</p>
       <div class="card acc-blue">
         ${error ? `<div class="err">${esc(error)}</div>` : ''}
         <form method="post" action="/login">
           <label for="shopId">Shop id</label>
           <input id="shopId" name="shopId" required maxlength="60" value="${esc(shopId)}"
                  placeholder="corner-shop" autocapitalize="none" autocorrect="off" spellcheck="false">
           <label for="token">Access token</label>
           <input id="token" name="token" type="password" required
                  autocomplete="current-password" placeholder="&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;">
           <button type="submit" style="width:100%">Sign in</button>
         </form>
       </div>
       <p class="muted">No shop yet? <a href="/signup">Set one up</a>.
       Lost your token? <a href="/recover${shopId ? `?shop=${encodeURIComponent(shopId)}` : ''}">Recover access</a>.</p>
     </div>`,
  );

/* -------------------------------------------------------- support --- */

const qa = (q, a, first = false) =>
  `<div class="qa${first ? ' first' : ''}"><h3>${esc(q)}</h3><p>${a}</p></div>`;

export const supportPage = ({ supportEmail = null } = {}) =>
  shell(
    'Support — TapReceipt',
    `<h1 style="font-size:26px;margin:0 0 6px">Support</h1>
     <p class="muted" style="margin-top:0">The things that go wrong most often, and what to do
     about them.</p>

     <div class="card acc-amber"><h2>${hIcon('bolt')}The tap did not bring up a receipt</h2>
       ${qa('Nothing happened when the phone touched the card',
            'Most phones read NFC from the top third of the back, not the middle. Hold that part '
            + 'flat against the card for a second. If the phone is in a thick or metal case, take it out '
            + 'and try again.', true)}
       ${qa('It opened, but said no recent receipt',
            'The receipt is claimed by the first tap after the payment, within your collection window. '
            + 'If the customer tapped before the payment finished, or someone already tapped that till, '
            + 'there is nothing waiting. Resend it from Receipts in your dashboard — open the sale '
            + 'and send the customer its link.')}
       ${qa('It opens plain text instead of a page',
            'The card was encoded with something that is not a full web address. Re-encode it with the '
            + 'exact URL shown under NFC cards, including the https:// at the front.')}
     </div>

     <div class="card acc-green"><h2>${hIcon('plug')}Payments are not reaching TapReceipt</h2>
       ${qa('No terminals appear on the dashboard',
            'A terminal shows up the first time it sends a payment. Take one real or test payment on '
            + 'it, then reload the dashboard — it appears under terminals waiting to be mapped.', true)}
       ${qa('Payments work but no receipts appear',
            'Check the webhook URL and signing secret in Connections match what your payment provider '
            + 'has. A wrong secret is rejected silently on purpose, so that nobody can post fake '
            + 'receipts to your shop.')}
       ${qa('Receipts appear on the wrong till',
            'Two terminals are mapped to the same till id. Open Connections and give each its own.')}
     </div>

     <div class="card acc-blue"><h2>${hIcon('lock')}Getting back in</h2>
       ${qa('I have lost my access token',
            'Only a hash of it is stored, so it cannot be looked up or resent. If you gave an email '
            + 'address at signup, use Recover access on your shop’s sign-in page. If you did not, '
            + 'and another person on your team can still sign in, they can issue you a new token from Team.', true)}
       ${qa('I have forgotten my shop id',
            'It is in the web address of your dashboard and in the signup email. It is usually your '
            + 'shop name in lower case with hyphens.')}
       ${qa('Somebody has left the team',
            'Revoke their token under Team. It stops working immediately, and the others keep working.')}
     </div>

     <div class="card acc-purple"><h2>${hIcon('brush')}Receipts and the shop</h2>
       ${qa('Changing what the receipt says',
            'Receipt design controls the logo, colour, header lines, VAT note, an offer and the small '
            + 'print. The preview updates as you type, and you can keep several saved styles.', true)}
       ${qa('Finding one particular sale',
            'Every receipt carries a short code, printed on it. Paste that code into the search box '
            + 'under Receipts.')}
       ${qa('A customer wants their receipt deleted',
            'Open it under Receipts and delete it. Receipts are deleted automatically 30 days after '
            + 'the sale in any case.')}
     </div>

     <div class="card acc-blue"><h2>${hIcon('question')}Still stuck</h2>
       <p class="muted" style="margin:0">${
         supportEmail
           ? `Email <a href="mailto:${esc(supportEmail)}">${esc(supportEmail)}</a> with your shop id and `
             + 'roughly when the problem happened. Never send your access token.'
           : 'Contact the person who set up your shop. Have your shop id and roughly when the problem '
             + 'happened to hand — and never send anyone your access token.'
       }</p>
     </div>

     <p class="muted" style="margin-top:28px"><a href="/">Back</a> &middot;
     <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a></p>`,
  );

/** Asks which shop, then hands off to that shop's recovery page. */
export const recoverStartPage = ({ error } = {}) =>
  shell(
    'Recover access — TapReceipt',
    `<div class="narrow">
       <h1 style="font-size:26px;margin:0 0 6px">Recover access</h1>
       <p class="muted" style="margin-top:0">Which shop is it? We will send a sign-in link to the
       email address held for it.</p>
       <div class="card acc-blue">
         ${error ? `<div class="err">${esc(error)}</div>` : ''}
         <form method="get" action="/recover">
           <label for="shop">Shop id</label>
           <input id="shop" name="shop" required maxlength="60" placeholder="corner-shop"
                  autocapitalize="none" autocorrect="off" spellcheck="false">
           <button type="submit" style="width:100%">Continue</button>
         </form>
       </div>
       <p class="muted"><a href="/login">Back to sign in</a></p>
     </div>`,
  );

/* ------------------------------------------------------ group view --- */

export const groupLoginPage = ({ error } = {}) =>
  shell('Head office sign-in — TapReceipt',
    `<div class="narrow">
       <h1 style="font-size:26px;margin:0 0 6px">Head office</h1>
       <p class="muted" style="margin-top:0">One sign-in for every branch.</p>
       <div class="card acc-blue">
         ${error ? `<div class="err">${esc(error)}</div>` : ''}
         <form method="post" action="/group/login">
           <label for="token">Group access token</label>
           <input id="token" name="token" type="password" required autocomplete="current-password"
                  placeholder="&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;">
           <button type="submit" style="width:100%">Sign in</button>
         </form>
       </div>
       <p class="muted">Signing in to a single shop? <a href="/login">Use the shop sign-in</a>.</p>
     </div>`);
