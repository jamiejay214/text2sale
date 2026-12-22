import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { authenticate, requireSameUser } from "@/lib/auth-guard";

// CLIENT UPDATE NEEDED: dashboard must send Authorization header

function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("Stripe is not configured. Add STRIPE_SECRET_KEY to environment variables.");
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
    const { amount, userId, returnTo } = await req.json();

    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 1 || amount > 100000 || Math.abs(Math.round(amount * 100) - amount * 100) > 0.000001 || !userId) {
      return NextResponse.json(
        { success: false, error: "Enter a valid amount from $1 to $100,000, with at most two decimal places." },
        { status: 400 }
      );
    }

    const forbid = requireSameUser(auth.user.id, userId);
    if (forbid) return forbid;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://text2sale.com";

    // Guided setup picks up where it left off after paying.
    const back = returnTo === "setup" ? "/dashboard?setup=1&" : "/dashboard?";

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      customer_email: auth.user.email || undefined,
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `Text2Sale Wallet — $${amount.toFixed(2)}`,
              description: `Add $${amount.toFixed(2)} to your Text2Sale wallet`,
            },
            unit_amount: Math.round(amount * 100), // cents
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      success_url: `${appUrl}${back}payment=success&amount=${amount}`,
      cancel_url: `${appUrl}${back}payment=cancelled`,
      metadata: {
        userId: auth.user.id,
        amount: amount.toString(),
        type: "wallet_topup",
      },
    });

    return NextResponse.json({ success: true, url: session.url });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : "Unknown error";
    console.error("Stripe checkout error:", errMsg);
    return NextResponse.json(
      { success: false, error: errMsg },
      { status: 500 }
    );
  }
}
