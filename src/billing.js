/**
 * Subscription state.
 *
 * A deliberate product decision lives here: when a shop stops paying, their
 * customers' receipts keep working. The customer did not fail to pay, and a
 * receipt is a record of a purchase they already made — breaking those links
 * would punish the wrong person and destroy trust in the tap. What lapses
 * instead is the shop's ability to change things: no new connections, no new
 * tills. Existing receipts stay readable for their full retention period.
 */
export function subscriptionState(sub, now = new Date()) {
  if (!sub) return { state: 'unknown', canConfigure: true, daysLeft: null };

  const trialEnds = sub.trialEndsAt ? new Date(sub.trialEndsAt) : null;
  const daysLeft = trialEnds ? Math.ceil((trialEnds - now) / 86400000) : null;

  if (sub.status === 'active') return { state: 'active', canConfigure: true, daysLeft: null };

  if (sub.status === 'trialing') {
    if (daysLeft !== null && daysLeft <= 0) {
      return { state: 'trial_ended', canConfigure: false, daysLeft: 0 };
    }
    return { state: 'trialing', canConfigure: true, daysLeft };
  }

  // past_due, cancelled, anything else
  return { state: 'lapsed', canConfigure: false, daysLeft: null };
}

export function subscriptionNotice({ state, daysLeft }) {
  switch (state) {
    case 'trialing':
      return daysLeft !== null && daysLeft <= 7
        ? { tone: 'warn', text: `Your trial ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}. Receipts keep working either way; you just will not be able to change settings after that.` }
        : null;
    case 'trial_ended':
      return { tone: 'stop', text: 'Your trial has ended. Receipts already issued still work for customers, and new ones are still collected — but settings are locked until you subscribe.' };
    case 'lapsed':
      return { tone: 'stop', text: 'Your subscription has lapsed. Customer receipts still work, but settings are locked until payment resumes.' };
    default:
      return null;
  }
}
