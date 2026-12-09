const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const money = (pence, currency = 'GBP') =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(pence / 100);

const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#eaf4fb;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#0a1f3c;display:flex;justify-content:center;padding:24px 16px}
  .card{background:#fff;width:100%;max-width:420px;border-radius:16px;box-shadow:0 8px 30px rgba(13,79,124,.12);overflow:hidden}
  .head{background:#1a6fa8;color:#fff;padding:20px 24px}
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
</style></head><body><div class="card">${body}</div></body></html>`;

export function receiptPage(r, shopName) {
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

  return page('Your receipt', `
    <div class="head"><h1>${esc(shopName ?? r.shopId)}</h1><p>${esc(when)}</p></div>
    ${banner}
    <div class="body"><table>${rows}
      <tr class="total"><td>Total</td><td class="r">${money(r.amountPence, r.currency)}</td></tr></table></div>
    <div class="foot">Bookmark this page to keep your receipt. Available until ${esc(until)}.</div>`);
}

export const messagePage = (title, text) =>
  page(title, `<div class="msg"><h1>${esc(title)}</h1><p>${esc(text)}</p></div>`);
