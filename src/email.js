/**
 * Pluggable email sender.
 *
 * With RESEND_API_KEY set, mail goes out. Without it, mail is logged and the
 * caller is told it was not delivered — so a recovery flow with no mail
 * configured fails visibly rather than appearing to work.
 */
export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY);

export async function sendEmail({ to, subject, text }) {
  if (!emailConfigured()) {
    console.log(`[email not configured] to=${to} subject=${subject}\n${text}`);
    return { sent: false, reason: 'not_configured' };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM ?? 'TapReceipt <onboarding@resend.dev>',
      to: [to],
      subject,
      text,
    }),
  });
  if (!res.ok) {
    console.error('email send failed', res.status, await res.text().catch(() => ''));
    return { sent: false, reason: 'send_failed' };
  }
  return { sent: true };
}
