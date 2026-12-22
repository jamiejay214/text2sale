import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { authenticate } from "@/lib/auth-guard";
import { PACKAGES, planShape, toPlanKey } from "@/lib/packages";
import type { PlanKey } from "@/lib/plans";
import { ensureMonthlyPrice } from "@/lib/stripe-plans";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

/** The retired AI package's monthly price. Complete now costs the same. */
const RETIRED_AI_CENTS = 11999;

type StoredPlan = Record<string, unknown>;

const toIso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** The stored plan with its name and price for `key`, keeping everything else. */
function withPlan(plan: StoredPlan, key: PlanKey): StoredPlan {
  return { ...plan, ...planShape(key, Number(plan.messageCost) === 0.0135 ? 0.0135 : undefined) };
}

/** Whether two stored plans say the same thing; a missing field equals null or false. */
function samePlan(a: StoredPlan, b: StoredPlan): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k] || null) === (b[k] || null));
}

// Brings an account's stored plan in line with its Stripe subscription. The
// dashboard calls this on every load, so it must never change what a customer
// bought or drop the dates the webhook saved.
export async function POST(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) return auth.response;

  const db = createClient(supabaseUrl, serviceKey);
  const { data: profile } = await db
    .from("profiles")
    .select("stripe_subscription_id, subscription_status, free_subscription, plan")
    .eq("id", auth.user.id)
    .single();

  if (!profile) {
    return NextResponse.json({ success: false, error: "Profile not found" }, { status: 404 });
  }

  // No paid subscription to read the plan from (comped, or not subscribed):
  // keep the plan the account was given and only fill in a legacy row.
  if (profile.free_subscription || !profile.stripe_subscription_id) {
    const plan = (profile.plan || {}) as StoredPlan;
    const next = withPlan(plan, toPlanKey(plan.key) || "text");
    const changed = !samePlan(plan, next);
    await db.from("profiles").update({ ...(changed ? { plan: next } : {}), ai_plan: true }).eq("id", auth.user.id);
    return NextResponse.json({ success: true, changed });
  }

  if (!process.env.STRIPE_SECRET_KEY) {
    return NextResponse.json({ success: false, error: "Payments are not configured." }, { status: 503 });
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: "2026-03-25.dahlia" });
  const subscription = await stripe.subscriptions.retrieve(profile.stripe_subscription_id);
  const item = subscription.items.data[0];
  if (!item) {
    return NextResponse.json({ success: false, error: "Subscription has no billing item." }, { status: 502 });
  }

  // Read the plan again after Stripe answers, so a plan change or webhook
  // that landed in the meantime isn't overwritten with an older copy.
  const { data: latest, error: latestError } = await db
    .from("profiles")
    .select("plan")
    .eq("id", auth.user.id)
    .single();
  if (latestError || !latest) {
    return NextResponse.json({ success: false, error: "Could not load your plan." }, { status: 500 });
  }
  const plan = (latest.plan || {}) as StoredPlan;

  // The plan paid for is stamped on the subscription. A downgrade booked for
  // renewal is stamped early, so today's plan stays until its date.
  const paidPlan = toPlanKey(subscription.metadata?.package);
  const pendingAt = typeof plan.pendingAt === "string" ? new Date(plan.pendingAt).getTime() : 0;
  const downgradeBooked = !!paidPlan && plan.pendingKey === paidPlan && pendingAt > Date.now();
  const planKey = (downgradeBooked ? null : paidPlan) || toPlanKey(plan.key) || "text";

  // Only migrate the exact retired AI price. Complete costs the same amount,
  // so a subscription that is on Complete, or on any current plan's price
  // (lib/stripe-plans.ts stamps those), is never touched. Custom/agency
  // pricing is left alone too.
  const retiredAiPrice =
    item.price.unit_amount === RETIRED_AI_CENTS &&
    planKey !== "complete" &&
    paidPlan !== "complete" &&
    !item.price.metadata?.text2sale_plan;
  if (retiredAiPrice) {
    const unifiedPrice = await ensureMonthlyPrice(stripe, Math.round(PACKAGES.standard.price * 100));
    await stripe.subscriptions.update(subscription.id, {
      items: [{ id: item.id, price: unifiedPrice.id }],
      proration_behavior: "none",
      metadata: { ...(subscription.metadata || {}), userId: auth.user.id, package: "standard" },
    });
  }

  // Trial and end dates come from Stripe, the same way the webhook sets them,
  // which also restores them on accounts that lost them.
  const trialing = subscription.status === "trialing";
  const trialEndsAt = trialing && subscription.trial_end ? toIso(subscription.trial_end) : null;
  const endTs = subscription.cancel_at ?? item.current_period_end;
  const next: StoredPlan = {
    ...withPlan(plan, planKey),
    // A booked downgrade is cleared only once it has taken effect.
    ...(plan.pendingKey && plan.pendingKey === paidPlan && !downgradeBooked ? { pendingKey: null, pendingAt: null } : {}),
    trialEndsAt,
    trialCancels: !!trialEndsAt && subscription.cancel_at_period_end,
    endsAt: !trialing && subscription.cancel_at_period_end && endTs ? toIso(endTs) : null,
  };
  const planChanged = !samePlan(plan, next);

  await db
    .from("profiles")
    .update({
      ...(planChanged ? { plan: next } : {}),
      ai_plan: ["active", "trialing"].includes(subscription.status) || subscription.cancel_at_period_end,
    })
    .eq("id", auth.user.id);

  return NextResponse.json({ success: true, changed: planChanged || retiredAiPrice });
}
