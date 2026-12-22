// ── New-customer offer ─────────────────────────────────────────────────────
// Plans with texting (Text, Complete) are paid at checkout and come with a
// 14-day money-back guarantee. Texting needs carrier registration, which only
// starts once someone has paid, so a trial would just be waiting. The 14 days
// start when carriers approve them. Refunds are made by hand in Stripe.
//
// Dialer can be used right away, so it keeps a 7-day free trial: checkout
// collects a card and Stripe takes the first payment when the trial ends
// unless the subscription is canceled first.
//
// Either offer is for a customer's first subscription only. The terms are in
// lib/legal-text.ts; what a trial unlocks is in lib/entitlements.ts.

import { PLANS, type PlanKey } from "./plans";

export const TRIAL_DAYS = 7;
export const GUARANTEE_DAYS = 14;

export type Offer = "trial" | "guarantee";

export function offerFor(plan: PlanKey): Offer {
  return PLANS[plan].capabilities.includes("texting") ? "guarantee" : "trial";
}

/** What a new customer is agreeing to, shown next to the plan and at checkout. */
export function offerTerms(plan: PlanKey): string {
  const price = `$${PLANS[plan].price}/month`;
  return offerFor(plan) === "trial"
    ? `${TRIAL_DAYS}-day free trial for new customers. Add a card at checkout; ${price} is charged when the trial ends unless you cancel first.`
    : `${price}, charged at signup. New customers get a ${GUARANTEE_DAYS}-day money-back guarantee that starts the day carriers approve you to text.`;
}

/** Both offers in one answer, for pages that cover every plan. */
export const OFFER_QUESTION = "Is there a free trial or money-back guarantee?";
export const OFFER_ANSWER = `Yes, for new customers. Text and Complete are charged at signup and come with a ${GUARANTEE_DAYS}-day money-back guarantee that starts the day carriers approve you to text, so the wait for approval doesn't use it up. If carriers never approve you, we refund your subscription. Dialer starts with a ${TRIAL_DAYS}-day free trial: you add a card at signup and the first payment is taken when the trial ends unless you cancel before then.`;

/** Last day of the guarantee once texting is live (ISO), or null before that. */
export function guaranteeEndsAt(profile: {
  plan?: { guarantee?: boolean } | null;
  messaging_status?: string | null;
  messaging_status_at?: string | null;
}): string | null {
  if (!profile.plan?.guarantee || profile.messaging_status !== "ACTIVE" || !profile.messaging_status_at) return null;
  const approved = new Date(profile.messaging_status_at).getTime();
  return Number.isFinite(approved) ? new Date(approved + GUARANTEE_DAYS * 86_400_000).toISOString() : null;
}

/** Short date for customer copy, e.g. "Nov 24". */
export function trialEndLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
}
