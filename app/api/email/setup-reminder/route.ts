import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { teamDatabase } from "@/lib/workspace-auth";
import { sendCustomerEmail } from "@/lib/customer-email-send";
import { setupReminderEmail } from "@/lib/customer-emails";
import { HOUR, reminderStep } from "@/lib/setup-reminder";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!process.env.STRIPE_SECRET_KEY || !process.env.RESEND_API_KEY) {
    return NextResponse.json({ error: "Missing reminder configuration" }, { status: 503 });
  }
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { timeout: 5000, maxNetworkRetries: 0 });
  const db = teamDatabase();
  const started = Date.now();
  let sent = 0, errors = 0;
  const candidates = () => db.from("profiles").select("id,stripe_subscription_id,stripe_customer_id")
    .eq("subscription_status", "active").eq("role", "user").is("manager_id", null)
    .eq("free_subscription", false).eq("paused", false)
    .in("messaging_status", ["NOT_STARTED", "AWAITING_PAYMENT"])
    .not("stripe_subscription_id", "is", null).order("created_at", { ascending: false });
  const { data, error } = await candidates().limit(500);
  if (error) return NextResponse.json({ error: "Account lookup failed" }, { status: 503 });

  for (const account of data || []) {
    if (Date.now() - started > 35000) break;
    const id = "setup_reminder:" + account.id;
    try {
      const { data: prior } = await db.from("platform_health").select("level,updated_at,detail").eq("id", id).maybeSingle().throwOnError();
      const now = Date.now();
      const first = prior?.detail?.first || now;
      // Never retry ambiguous deliveries outside the provider's deduplication window.
      if (prior && (prior.level !== "sending" || now - first >= 23 * HOUR ||
          now - Date.parse(prior.updated_at) < HOUR || prior.detail?.attempt >= 3)) continue;

      const sub = await stripe.subscriptions.retrieve(account.stripe_subscription_id, { expand: ["latest_invoice"] });
      const invoice = sub.latest_invoice;
      if (sub.customer !== account.stripe_customer_id || sub.status !== "active" || sub.cancel_at_period_end ||
          sub.cancel_at || sub.pause_collection || !invoice || typeof invoice === "string" ||
          invoice.status !== "paid" || invoice.amount_paid <= 0 || !invoice.status_transitions.paid_at) continue;
      const paidAt = invoice.status_transitions.paid_at * 1000;
      // Exclude renewals, including subscriptions that began with a free trial.
      if (now - (sub.trial_end || sub.created) * 1000 > 7 * 24 * HOUR || now - paidAt < HOUR) continue;
      const { data: auth, error: authError } = await db.auth.admin.getUserById(account.id);
      if (authError) throw authError;
      const email = auth.user?.email?.trim().toLowerCase();
      if (!email || !auth.user?.email_confirmed_at) continue;
      const { data: suppressed } = await db.from("email_suppressions").select("email").eq("email", email).limit(1).throwOnError();
      if (suppressed?.length) continue;

      // Re-read after external lookups so a customer who just finished is skipped.
      const { data: p } = await db.from("profiles")
        .select("role,manager_id,paused,free_subscription,subscription_status,stripe_subscription_id,stripe_customer_id,plan,messaging_status,a2p_registration,wallet_balance,owned_numbers,custom_domain,industry,email,phone")
        .eq("id", account.id).eq("stripe_subscription_id", sub.id).eq("stripe_customer_id", sub.customer).maybeSingle().throwOnError();
      if (!p || p.email?.trim().toLowerCase() !== email) continue;
      const step = reminderStep(p, paidAt, Date.now());
      if (!step || (prior && prior.detail?.step !== step)) continue;

      const stamp = new Date().toISOString();
      const claim = { level: "sending", updated_at: stamp, detail: { first, step, attempt: (prior?.detail?.attempt || 0) + 1 } };
      const result = prior
        ? await db.from("platform_health").update(claim).eq("id", id).eq("level", "sending").eq("updated_at", prior.updated_at).select("id")
        : await db.from("platform_health").insert({ id, ...claim }).select("id");
      if (result.error?.code === "23505") continue;
      if (result.error) throw result.error;
      if (!result.data?.length) continue;
      if (!await sendCustomerEmail(email, setupReminderEmail(step), id)) { errors++; continue; }
      await db.from("platform_health").update({ level: "sent", alerted_at: new Date().toISOString() })
        .eq("id", id).eq("updated_at", stamp).throwOnError();
      sent++;
    } catch { errors++; }
  }
  if (errors) console.error("Setup reminder errors", errors);
  return NextResponse.json({ sent, errors }, { status: errors ? 503 : 200 });
}
