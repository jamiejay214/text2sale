import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { authenticate, requireSameUser } from "@/lib/auth-guard";
import { planShape, toPlanKey } from "@/lib/packages";
import { prepareWelcomeCode } from "@/lib/stripe-welcome-offer";
import { ensurePlanPrice } from "@/lib/stripe-plans";
import { offerFor, offerTerms, TRIAL_DAYS } from "@/lib/trial";

// CLIENT UPDATE NEEDED: dashboard must send Authorization header

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("Stripe is not configured.");
  }
  return new Stripe(process.env.STRIPE_SECRET_KEY, {
    apiVersion: "2026-03-25.dahlia",
  });
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticate(req);
    if (!auth.ok) return auth.response;

    const stripe = getStripe();
    const supabase = createClient(supabaseUrl, supabaseKey);
    const { userId: bodyUserId, userEmail, package: requestedPackage } = await req.json();

    if (!bodyUserId || !userEmail) {
      return NextResponse.json(
        { success: false, error: "Missing userId or userEmail" },
        { status: 400 }
      );
    }

    const forbid = requireSameUser(auth.user.id, bodyUserId);
    if (forbid) return forbid;

    const userId = auth.user.id;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://text2sale.com";

    // Get user's profile including their plan price
    const { data: profile } = await supabase
      .from("profiles")
      .select("stripe_customer_id, subscription_status, plan")
      .eq("id", userId)
      .single();

    if (["active", "trialing", "canceling"].includes(String(profile?.subscription_status))) {
      return NextResponse.json(
        { success: false, error: "You already have an active subscription" },
        { status: 400 }
      );
    }

    // Text, Dialer or Complete (lib/plans.ts): the plan asked for at
    // checkout, else the one chosen at signup, else Text. Prices always come
    // from lib/plans.ts, never from a price stored on the profile.
    const pkg = toPlanKey(requestedPackage) || toPlanKey(profile?.plan?.key) || "text";
    const messageCost = Number(profile?.plan?.messageCost) === 0.0135 ? 0.0135 : undefined;

    let customerId = profile?.stripe_customer_id;

    await supabase
      .from("profiles")
      .update({ plan: planShape(pkg, messageCost) })
      .eq("id", userId);

    // Create or reuse Stripe customer
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: auth.user.email,
        metadata: { userId },
      }, { idempotencyKey: "text2sale-subscription-customer-" + userId });
      customerId = customer.id;

      await supabase
        .from("profiles")
        .update({ stripe_customer_id: customerId })
        .eq("id", userId);
    }

    const price = await ensurePlanPrice(stripe, pkg);

    // The new-customer offer (lib/trial.ts), once per customer: anyone who has
    // had a subscription before (paid, trialed or canceled) pays from day one
    // with no guarantee.
    const previous = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 1 });
    const offer = previous.data.length === 0 ? offerFor(pkg) : null;
    const trial = offer === "trial";
    const guarantee: Record<string, string> = offer === "guarantee" ? { guarantee: "14d" } : {};

    const { data: claim, error: claimError } = await supabase.from("welcome_offer_claims")
      .select("email").eq("email", auth.user.email?.trim().toLowerCase() || "").maybeSingle();
    if (claimError) throw new Error("Could not check your subscription offer. Please retry.");
    const allowCode = !!claim && await prepareWelcomeCode(stripe, customerId);

    // Create Checkout Session for subscription
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      payment_method_types: ["card"],
      line_items: [{ price: price.id, quantity: 1 }],
      mode: "subscription",
      allow_promotion_codes: allowCode,
      // A card is collected even for the trial; Stripe charges it when the
      // trial ends, and cancels the trial if no card is on file by then.
      payment_method_collection: "always",
      success_url: `${appUrl}/thank-you?session_id={CHECKOUT_SESSION_ID}&plan=${pkg}`,
      ...(offer ? { custom_text: { submit: { message: offerTerms(pkg) } } } : {}),
      cancel_url: `${appUrl}/dashboard?subscription=cancelled`,
      metadata: {
        userId,
        type: "subscription",
        package: pkg,
        ...guarantee,
      },
      subscription_data: {
        metadata: {
          userId,
          package: pkg,
          ...guarantee,
        },
        ...(trial
          ? {
              trial_period_days: TRIAL_DAYS,
              trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } },
            }
          : {}),
      },
    });

    return NextResponse.json({ success: true, url: session.url });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : "Unknown error";
    console.error("Stripe subscription error:", errMsg);
    return NextResponse.json(
      { success: false, error: errMsg },
      { status: 500 }
    );
  }
}
