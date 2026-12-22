import { NextRequest, NextResponse } from "next/server";
import { planShape, toPlanKey } from "@/lib/packages";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import type { Db } from "@/lib/business-site";
import { VOLUME_SMS_RATE_PER_SEGMENT, VOLUME_SMS_UNLOCK_AMOUNT } from "@/lib/sms-pricing";
import { NUMBER_MONTHLY_FEE } from "@/lib/telnyx-10dlc";
import { receiptEmail } from "@/lib/customer-emails";
import { sendCustomerEmail } from "@/lib/customer-email-send";
import { notifyCommand } from "@/lib/command-notify";
import { releaseAccountNumbers } from "@/lib/release-numbers";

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

/**
 * Wake an account the activation driver is holding on payment, so it resumes
 * within a minute of the money arriving instead of at its next scheduled
 * retry. Best-effort: the driver would pick the account up regardless.
 */
async function nudgeActivation(supabase: Db, userId: string, statuses: string[]) {
  try {
    await supabase
      .from("profiles")
      .update({ messaging_next_attempt_at: new Date().toISOString() })
      .eq("id", userId)
      .in("messaging_status", statuses);
  } catch (e) {
    console.error("[stripe-webhook] activation nudge failed:", e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const stripe = getStripe();
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET!;
    const body = await req.text();
    const signature = req.headers.get("stripe-signature");

    if (!signature) {
      return NextResponse.json({ error: "No signature" }, { status: 400 });
    }

    let event: Stripe.Event;

    try {
      event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
    } catch {
      console.error("Webhook signature verification failed");
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    // ── Webhook idempotency ────────────────────────────────────────────────
    // Stripe retries failed webhooks for up to 3 days. Without this guard a
    // retry could double-credit the wallet, re-pay a referral bonus, or
    // re-charge the monthly number fee. We insert the event.id into a
    // dedupe table; a unique-violation means we already processed it.
    try {
      const { error: dedupeErr } = await supabase
        .from("stripe_events")
        .insert({ id: event.id, event_type: event.type });
      if (dedupeErr) {
        // Postgres code 23505 = unique_violation. Everything else is fatal.
        const code = (dedupeErr as { code?: string }).code;
        if (code === "23505") {
          console.log(`[stripe-webhook] duplicate event ${event.id} (${event.type}), skipping`);
          return NextResponse.json({ received: true, duplicate: true });
        }
        console.error("[stripe-webhook] dedupe insert failed:", dedupeErr);
        // Fail open — better to double-process than silently drop, but this
        // should only happen if the migration hasn't been applied.
      }
    } catch (e) {
      console.error("[stripe-webhook] dedupe check threw:", e);
    }

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.userId;
      const sessionType = session.metadata?.type;

      // A subscription payment never becomes wallet credit, even for a
      // checkout created without our metadata (e.g. from the Stripe dashboard).
      if (sessionType === "subscription" || session.mode === "subscription") {
        // Subscription checkout completed — handled by customer.subscription.created
        // Just log it
        console.log("Subscription checkout completed for user:", userId);
      } else {
        // Wallet top-up — only credit a SETTLED payment, and credit the amount
        // Stripe actually collected (amount_total), using client metadata only
        // as a fallback. Prevents crediting on unpaid/async sessions or trusting
        // a tampered metadata amount over the real charge.
        const paid = !session.payment_status || session.payment_status === "paid";
        const metaAmount = parseFloat(session.metadata?.amount || "0");
        const amount =
          typeof session.amount_total === "number"
            ? session.amount_total / 100
            : metaAmount;

        if (userId && amount && paid) {
          // ── Atomic, idempotent wallet credit ───────────────────────────
          // Previously this read wallet_balance, added `amount`, and wrote
          // back — a classic read-modify-write race. A checkout.session.
          // completed landing on one lambda at the same moment as an
          // invoice.payment_succeeded on another would both read the same
          // starting balance and the second write would clobber the first,
          // silently losing one of the updates. `credit_wallet` is an
          // atomic RPC that also dedupes on the idempotency key — using
          // event.id as the key means even if the stripe_events dedupe
          // above fails open (e.g. migration missing), the same webhook
          // can't credit the wallet twice.
          const { error: creditErr } = await supabase.rpc("credit_wallet", {
            p_user_id: userId,
            p_amount: amount,
            p_idempotency_key: event.id,
            p_description: `Stripe payment — $${amount.toFixed(2)}`,
          });
          if (creditErr) {
            console.error("[stripe-webhook] credit_wallet failed:", creditErr);
          } else {
            // An activation parked on "add funds" resumes on its own.
            await nudgeActivation(supabase, userId, ["AWAITING_PAYMENT"]);
          }

          // Read the fresh balance + metadata for the audit log / referral
          // check. Any arithmetic on numbers here is derived; the wallet
          // itself is already settled atomically above.
          const { data: profile } = await supabase
            .from("profiles")
            .select("email, wallet_balance, usage_history, total_deposited, referred_by, referral_rewarded, first_name, last_name, plan")
            .eq("id", userId)
            .single();

          if (profile) {
            const newBalance = Number(profile.wallet_balance) || 0;
            const newTotalDeposited = Number(profile.total_deposited || 0);

            // A single $500+ wallet purchase unlocks the approved volume SMS
            // rate. The customer still pays the full wallet amount and receives
            // the full wallet amount; the discount lives only in SMS pricing.
            if (amount >= VOLUME_SMS_UNLOCK_AMOUNT) {
              const currentPlan = (profile.plan || {}) as Record<string, unknown>;
              await supabase
                .from("profiles")
                .update({
                  plan: {
                    ...currentPlan,
                    name: "Text2Sale",
                    price: 39.99,
                    messageCost: VOLUME_SMS_RATE_PER_SEGMENT,
                  },
                })
                .eq("id", userId);
            }

            const entry = {
              id: `stripe_${event.id}`,
              type: "fund_add",
              amount,
              description: `Stripe payment — $${amount.toFixed(2)}`,
              createdAt: new Date().toISOString(),
              status: "succeeded",
            };

            // Append audit entry — best-effort. If two concurrent writes
            // race, one audit entry might be lost (JSONB array is not
            // append-atomic here), but the wallet itself is correct.
            await supabase
              .from("profiles")
              .update({
                usage_history: [entry, ...(profile.usage_history || [])],
              })
              .eq("id", userId);

            // Email the customer a receipt for the funds they just added.
            await sendCustomerEmail(
              profile.email,
              receiptEmail({
                name: `${profile.first_name || ""} ${profile.last_name || ""}`.trim(),
                kind: "funds",
                items: [{ description: "Funds added to your Text2Sale balance", amount }],
                total: amount,
                receiptId: `T2S-${event.id.slice(-8).toUpperCase()}`,
              }),
              `receipt-${event.id}`,
            ).catch(() => {});

            await notifyCommand(supabase, {
              eventKey: `payment:${event.id}`,
              kind: "payment",
              title: `💵 Funds added — $${amount.toFixed(2)}`,
              body: `${`${profile.first_name || ""} ${profile.last_name || ""}`.trim() || profile.email || "A customer"} topped up their balance.`,
            });

            // ── Referral bonus — atomic flag flip gates the payout ──────
            // Before: check `!referral_rewarded`, then separately write
            //         `referral_rewarded: true`. Two concurrent top-ups
            //         both passed the check and both paid the bonus.
            // Now: the UPDATE with `.eq("referral_rewarded", false)` is
            //      atomic — only the FIRST request wins, and only the
            //      winner proceeds to credit either party. Combined with
            //      distinct idempotency keys per credit, this is safe
            //      against retries AND concurrent events.
            if (
              profile.referred_by &&
              !profile.referral_rewarded &&
              newTotalDeposited >= 50
            ) {
              const { data: flipped } = await supabase
                .from("profiles")
                .update({ referral_rewarded: true })
                .eq("id", userId)
                .eq("referral_rewarded", false)
                .select("id")
                .single();

              if (flipped) {
                const now = new Date().toISOString();

                // Award $50 to the NEW USER
                await supabase.rpc("credit_wallet", {
                  p_user_id: userId,
                  p_amount: 50,
                  p_idempotency_key: `${event.id}_ref_new`,
                  p_description: "Referral bonus — $50 for joining with a code",
                });
                await supabase
                  .from("profiles")
                  .update({
                    usage_history: [
                      {
                        id: `referral_bonus_${event.id}`,
                        type: "fund_add",
                        amount: 50,
                        description: "Referral bonus — $50 reward for joining with a referral code",
                        createdAt: now,
                        status: "succeeded",
                      },
                      ...(profile.usage_history || []),
                      entry,
                    ],
                  })
                  .eq("id", userId);

                // Award $100 to the REFERRER
                await supabase.rpc("credit_wallet", {
                  p_user_id: profile.referred_by,
                  p_amount: 100,
                  p_idempotency_key: `${event.id}_ref_src`,
                  p_description: `Referral bonus — $100 for referring ${profile.first_name || "a friend"} (deposited $50+)`,
                });

                const { data: referrer } = await supabase
                  .from("profiles")
                  .select("usage_history")
                  .eq("id", profile.referred_by)
                  .single();

                if (referrer) {
                  await supabase
                    .from("profiles")
                    .update({
                      usage_history: [
                        {
                          id: `referral_reward_${event.id}`,
                          type: "fund_add",
                          amount: 100,
                          description: `Referral bonus — $100 for referring ${`${profile.first_name || ""} ${profile.last_name || ""}`.trim() || "a friend"} (deposited $50+)`,
                          createdAt: now,
                          status: "succeeded",
                        },
                        ...(referrer.usage_history || []),
                      ],
                    })
                    .eq("id", profile.referred_by);
                }

                console.log(`Referral bonus awarded: $50 to ${userId}, $100 to ${profile.referred_by}`);
              }
            }
            // Touch newBalance so linters don't complain about unused
            // state; it's kept for debugging in logs.
            void newBalance;
          }
        }
      }
    }

    // Subscription created or updated
    if (event.type === "customer.subscription.created" || event.type === "customer.subscription.updated") {
      const subscription = event.data.object as Stripe.Subscription;
      const userId = subscription.metadata?.userId;
      const status = subscription.status; // active, past_due, canceled, etc.

      if (userId) {
        // A trial stays "trialing" even when set to cancel: "canceling"
        // counts as paid (lib/messaging-status.ts isEntitled) and would start
        // the 10DLC registration Text2Sale pays for.
        const subStatus = status === "trialing"
          ? "trialing"
          : subscription.cancel_at_period_end
          ? "canceling"
          : status === "active"
            ? "active"
            : status === "past_due"
              ? "past_due"
              : "inactive";

        // Skip status override if admin has granted a free subscription — we
        // don't want Stripe's "inactive" state to clobber the comp.
        const { data: current } = await supabase
          .from("profiles")
          .select("free_subscription, free_ai_plan, plan")
          .eq("id", userId)
          .single();
        const update: Record<string, unknown> = {
          stripe_subscription_id: subscription.id,
        };
        if (!current?.free_subscription) update.subscription_status = subStatus;

        // The trial's end date and whether it is set to cancel, for the
        // dashboard notice; cleared once the first payment is taken.
        const trialEndsAt = status === "trialing" && subscription.trial_end
          ? new Date(subscription.trial_end * 1000).toISOString()
          : null;
        const trialCancels = !!trialEndsAt && subscription.cancel_at_period_end;

        // The plan paid for (Text, Dialer, Complete) is stamped on the
        // subscription. A downgrade booked for renewal keeps today's plan
        // until its date (see lib/entitlements.ts planKeyOf).
        const paidPlan = toPlanKey(subscription.metadata?.package);
        if (paidPlan && !current?.free_subscription) {
          const plan = (current?.plan || {}) as Record<string, unknown>;
          const pendingAt = typeof plan.pendingAt === "string" ? new Date(plan.pendingAt).getTime() : 0;
          const downgradeBooked = plan.pendingKey === paidPlan && pendingAt > Date.now();
          if (!downgradeBooked && plan.key !== paidPlan) {
            const shape = planShape(paidPlan, Number(plan.messageCost) === 0.0135 ? 0.0135 : undefined);
            update.plan = { ...plan, ...shape, pendingKey: null, pendingAt: null };
          }
        }

        // The AI features follow the package that is actually being paid for.
        // The package is stamped on the subscription at checkout (and by the
        // plan switch), so an AI signup is never left on Standard features
        // and a Standard one never gets AI for free. Subscriptions that
        // predate the stamp have no package and are left as they are, as are
        // accounts an admin has comped.
        if (!current?.free_subscription && !current?.free_ai_plan) {
          update.ai_plan = subStatus === "active" || subStatus === "canceling";
        }
        if (!current?.free_subscription) {
          const plan = (update.plan || current?.plan || {}) as Record<string, unknown>;
          // When a paid plan is set to end, the last day of access.
          const periodEnd = subscription.items?.data?.[0]?.current_period_end;
          const endTs = subscription.cancel_at ?? periodEnd;
          const endsAt = status !== "trialing" && subscription.cancel_at_period_end && endTs
            ? new Date(endTs * 1000).toISOString()
            : null;
          const guarantee = subscription.metadata?.guarantee === "14d";
          if (!!plan.guarantee !== guarantee || (plan.trialEndsAt ?? null) !== trialEndsAt || !!plan.trialCancels !== trialCancels || (plan.endsAt ?? null) !== endsAt) {
            update.plan = { ...plan, trialEndsAt, trialCancels, endsAt, guarantee };
          }
        }
        await supabase.from("profiles").update(update).eq("id", userId);

        // Paying again releases an activation that was waiting on it.
        if (subStatus === "active" || subStatus === "canceling") {
          await nudgeActivation(supabase, userId, [
            "BUSINESS_SUBMITTED",
            "BRAND_APPROVED",
            "CAMPAIGN_APPROVED",
            "AWAITING_PAYMENT",
          ]);
        }
      }
    }

    // Subscription deleted (fully canceled)
    if (event.type === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;
      const userId = subscription.metadata?.userId;

      if (userId) {
        const { data: current } = await supabase
          .from("profiles")
          .select("free_subscription, free_ai_plan")
          .eq("id", userId)
          .single();
        const update: Record<string, unknown> = { stripe_subscription_id: null };
        if (!current?.free_subscription) update.subscription_status = "inactive";
        // No subscription, no AI plan — unless an admin comped it.
        if (!current?.free_subscription && !current?.free_ai_plan) update.ai_plan = false;
        await supabase.from("profiles").update(update).eq("id", userId);

        // A trial that ended without a payment: release the numbers it
        // bought, which would otherwise cost Text2Sale every month.
        const endedInTrial = !!subscription.trial_end && !!subscription.ended_at &&
          subscription.ended_at <= subscription.trial_end;
        if (endedInTrial && !current?.free_subscription) {
          const released = await releaseAccountNumbers(supabase, userId).catch((e) => {
            console.error("[stripe-webhook] trial number release failed:", e);
            return [] as string[];
          });
          if (released.length) console.log(`[stripe-webhook] released ${released.length} trial number(s) for ${userId}`);
        }
      }
    }

    // Invoice paid — log subscription payment and charge monthly number fees
    if (event.type === "invoice.payment_succeeded") {
      const invoice = event.data.object as Stripe.Invoice;
      const subDetails = invoice.parent?.subscription_details;

      // The $0 invoice that opens a free trial is not a payment: no receipt,
      // no history entry, and number fees wait for the first real charge.
      const trialOpening = (invoice.amount_paid || 0) === 0 && invoice.billing_reason === "subscription_create";

      if (subDetails && !trialOpening) {
        const userId = subDetails.metadata?.userId;

        if (userId) {
          const { data: profile } = await supabase
            .from("profiles")
            .select("email, first_name, usage_history, owned_numbers, wallet_balance, a2p_registration, plan")
            .eq("id", userId)
            .single();

          if (profile) {
            const now = new Date().toISOString();
            const entries = [];

            // A downgrade booked for this renewal takes effect now.
            const plan = (profile.plan || {}) as Record<string, unknown>;
            const pendingKey = toPlanKey(plan.pendingKey);
            if (pendingKey && typeof plan.pendingAt === "string" && new Date(plan.pendingAt).getTime() <= Date.now() + 60_000) {
              await supabase
                .from("profiles")
                .update({ plan: { ...plan, ...planShape(pendingKey, Number(plan.messageCost) === 0.0135 ? 0.0135 : undefined), pendingKey: null, pendingAt: null } })
                .eq("id", userId);
            }

            // Log subscription charge (stable id keyed on the invoice so a
            // webhook retry can't create a duplicate audit entry).
            entries.push({
              id: `sub_${invoice.id}`,
              type: "charge",
              amount: (invoice.amount_paid || 0) / 100,
              description: `Monthly subscription — ${typeof plan.name === "string" ? plan.name : "Text2Sale"}`,
              createdAt: now,
              status: "succeeded",
            });

            // Charge recurring phone-number fees via the SAME atomic,
            // period-claimed RPC the /api/billing/numbers cron uses, keyed on
            // the invoice's billing month. This prevents BOTH (a) double
            // billing when this webhook and the monthly cron both run, and
            // (b) a Stripe webhook retry re-charging the fee. Whichever path
            // claims the month first wins; the others become no-ops.
            const ownedNumbers = profile.owned_numbers || [];
            const numberCount = ownedNumbers.length;
            if (numberCount > 0) {
              const recurringCharge = Number((numberCount * NUMBER_MONTHLY_FEE).toFixed(2));
              const period = now.slice(0, 7); // "YYYY-MM"
              const { data: billed, error: billErr } = await supabase.rpc("bill_number_fee", {
                p_user_id: userId,
                p_amount: recurringCharge,
                p_period: period,
              });
              if (billErr) {
                console.error("[stripe-webhook] bill_number_fee failed:", billErr);
              } else if (billed !== null && billed !== undefined) {
                // Only log the fee if it actually charged this month.
                entries.push({
                  id: `numfee_${invoice.id}`,
                  type: "charge",
                  amount: recurringCharge,
                  description: `Monthly phone numbers — ${numberCount} number${numberCount > 1 ? "s" : ""} × $${NUMBER_MONTHLY_FEE.toFixed(2)}`,
                  createdAt: now,
                  status: "succeeded",
                });
              }
            }

            const updatedHistory = [...entries, ...(profile.usage_history || [])];
            await supabase
              .from("profiles")
              .update({ usage_history: updatedHistory })
              .eq("id", userId);

            // Email the customer a receipt for the subscription charge (card).
            const subAmount = (invoice.amount_paid || 0) / 100;
            if (subAmount > 0) {
              await sendCustomerEmail(
                profile.email,
                receiptEmail({
                  name: profile.first_name || "",
                  kind: "subscription",
                  items: [{ description: `${typeof plan.name === "string" ? plan.name : "Text2Sale"} — monthly subscription`, amount: subAmount }],
                  total: subAmount,
                  receiptId: invoice.number || `T2S-${event.id.slice(-8).toUpperCase()}`,
                }),
                `receipt-${event.id}`,
              ).catch(() => {});
              await notifyCommand(supabase, {
                eventKey: `payment:${event.id}`,
                kind: "payment",
                title: `💵 Subscription payment — $${subAmount.toFixed(2)}`,
                body: `${typeof plan.name === "string" ? plan.name : "Text2Sale"} · ${profile.email || ""}`,
              });
            }
          }
        }
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Stripe webhook error:", error);
    return NextResponse.json({ error: "Webhook failed" }, { status: 500 });
  }
}
