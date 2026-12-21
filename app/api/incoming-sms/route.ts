import { smsProgramResponses } from "@/lib/sms-consent";
import { canText } from "@/lib/entitlements";
import { after, NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { shouldAiSkipReply } from "@/lib/ai-decline-check";
import { verifyTelnyxSignature, allowUnverifiedInDev } from "@/lib/telnyx-verify";
import { hasAiAccess } from "@/lib/messaging-status";
import { spendableBalance } from "@/lib/call-metering";
import { MANDATORY_OPT_OUT_KEYWORDS, isFccRevocationReply, normalizeOptOutSettings } from "@/lib/opt-out";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const apiKey = process.env.TELNYX_API_KEY!;
const messagingProfileId = process.env.TELNYX_MESSAGING_PROFILE_ID || "";

// The AI auto-reply runs in after() and waits on /api/ai-reply (a 5 s
// human-feel delay plus the model round trip), so give it the same budget.
export const maxDuration = 60;

// Telnyx sends inbound SMS as POST webhook
export async function POST(req: NextRequest) {
  const supabase = createClient(supabaseUrl, supabaseKey);
  try {
    // Verify Telnyx signature before trusting any payload field. Without this,
    // anyone can POST to /api/incoming-sms and spoof inbound messages (creating
    // conversations, triggering AI replies that debit the target's wallet).
    const rawBody = await req.text();
    const sig = req.headers.get("telnyx-signature-ed25519") || "";
    const sigTs = req.headers.get("telnyx-timestamp") || "";
    const verified = await verifyTelnyxSignature(rawBody, sig, sigTs);
    if (!verified && !allowUnverifiedInDev("incoming-sms")) {
      console.warn("[incoming-sms] signature verification failed");
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
    const payload = JSON.parse(rawBody);
    const event = payload.data;

    if (!event) {
      return NextResponse.json({ status: "ok" });
    }

    // Webhook dedupe. Telnyx retries webhooks on any 5xx / network error,
    // which would double-process inbound messages — creating two
    // conversation rows, firing two opt-out replies, debiting two AI
    // auto-replies. Track the event id in telnyx_events and drop any
    // replay. Missing table → skip dedupe (log only) so we don't stop
    // processing; migration should create the table.
    const telnyxEventId: string | undefined = event.id;
    if (telnyxEventId) {
      const { error: dupeErr } = await supabase
        .from("telnyx_events")
        .insert({ event_id: telnyxEventId });
      if (dupeErr) {
        // 23505 is Postgres unique_violation → we've already processed this event.
        // Any other error (42P01 relation does not exist, etc) we log and continue.
        if ((dupeErr as { code?: string }).code === "23505") {
          console.log(`[incoming-sms] skipping duplicate Telnyx event ${telnyxEventId}`);
          return NextResponse.json({ status: "ok", deduped: true });
        }
        if ((dupeErr as { code?: string }).code !== "42P01") {
          console.warn("[incoming-sms] telnyx_events insert error:", dupeErr);
        }
      }
    }

    // Handle delivery receipts (message.finalized)
    if (event.event_type === "message.finalized") {
      return handleDeliveryReceipt(event.payload);
    }

    // Only process inbound SMS
    if (event.event_type !== "message.received") {
      return NextResponse.json({ status: "ok" });
    }

    const eventPayload = event.payload;
    const from = eventPayload?.from?.phone_number || "";
    const to = eventPayload?.to?.[0]?.phone_number || "";
    const body = eventPayload?.text || "";

    if (!from || !body) {
      return NextResponse.json({ status: "ok" });
    }

    // Normalize the incoming number for lookup
    const fromDigits = from.replace(/\D/g, "");
    const fromNormalized = fromDigits.startsWith("1") ? fromDigits.slice(1) : fromDigits;
    const fromFormatted = `(${fromNormalized.slice(0, 3)}) ${fromNormalized.slice(3, 6)}-${fromNormalized.slice(6)}`;

    // Normalize the `to` number (the user's 10DLC number that received the message)
    const toDigitsRaw = to.replace(/\D/g, "");
    const toNormalized = toDigitsRaw.startsWith("1") ? toDigitsRaw.slice(1) : toDigitsRaw;
    const toFormattedIn = `(${toNormalized.slice(0, 3)}) ${toNormalized.slice(3, 6)}-${toNormalized.slice(6)}`;

    // Step 1: Identify which user(s) own the receiving number. A number can be
    // SHARED across accounts, so we collect ALL owners. The previous
    // `.maybeSingle()` ERRORED whenever a number had more than one owner, which
    // dropped or misrouted every reply to a shared line — the cause of replies
    // landing in the wrong account / not showing up at all.
    // Oldest first: when nobody has the sender as a contact, the number's
    // original owner gets the text, not an agent it was shared with later.
    const { data: ownerRows } = await supabase
      .from("owned_phone_numbers")
      .select("user_id")
      .eq("digits", toNormalized)
      .order("created_at", { ascending: true });
    const ownerIds: string[] = Array.from(new Set((ownerRows || []).map((o) => o.user_id as string)));

    // Fallback for legacy numbers only present on profiles.owned_numbers.
    if (ownerIds.length === 0) {
      console.warn(`[incoming-sms] slow-path lookup for ${toNormalized}`);
      const { data: owners } = await supabase
        .from("profiles")
        .select("id, owned_numbers")
        .not("owned_numbers", "is", null);
      for (const p of owners || []) {
        const nums = (p.owned_numbers as Array<{ number?: string }> | null) || [];
        const match = nums.some((n) => {
          const d = (n.number || "").replace(/\D/g, "");
          const norm = d.startsWith("1") ? d.slice(1) : d;
          return norm && norm === toNormalized;
        });
        if (match) ownerIds.push(p.id);
      }
    }

    // Step 2: Find the contact for the sender, scoped to the number's owner(s).
    // The contact's OWNER is the account this reply belongs to — this is how we
    // route correctly on a SHARED number: the reply goes to whoever has this
    // lead as a contact (i.e. whoever actually texted them). The most recently
    // active matching contact wins if the same lead exists under two owners.
    // NOTE: .or() mis-parses parentheses in phone values, so use .in().
    const phoneVariants = [
      fromFormatted,                        // (954) 805-7882
      fromNormalized,                       // 9548057882
      `1${fromNormalized}`,                 // 19548057882
      `+1${fromNormalized}`,                // +19548057882
      `${fromNormalized.slice(0, 3)}-${fromNormalized.slice(3, 6)}-${fromNormalized.slice(6)}`, // 954-805-7882
      `${fromNormalized.slice(0, 3)}.${fromNormalized.slice(3, 6)}.${fromNormalized.slice(6)}`, // 954.805.7882
      from,                                 // whatever Telnyx sent
    ].filter((v, i, arr) => v && arr.indexOf(v) === i);

    const lookupContactByPhone = async () => {
      let q = supabase
        .from("contacts")
        .select("id, user_id, first_name, last_name, phone, created_at, dnc")
        .in("phone", phoneVariants);
      if (ownerIds.length > 0) q = q.in("user_id", ownerIds);
      return q.order("created_at", { ascending: false }).limit(1);
    };
    // Retry once if the lookup ERRORS. A transient DB failure that returns no
    // rows would otherwise make us believe the lead doesn't exist and
    // auto-create a DUPLICATE phone-only contact. That's not just inbox clutter
    // ("Unknown Contact" threads) — it records STOP opt-outs on the wrong row,
    // leaving the REAL lead textable (a compliance hole). So we only auto-create
    // when the lookup DEFINITIVELY returned zero rows with no error.
    let contactRes = await lookupContactByPhone();
    if (contactRes.error) {
      await new Promise((r) => setTimeout(r, 400));
      contactRes = await lookupContactByPhone();
    }
    const contactRows = contactRes.data;
    const contactLookupFailed = !!contactRes.error;

    let contact: { id: string; user_id: string; first_name?: string; last_name?: string; phone?: string; dnc?: boolean } | null =
      contactRows && contactRows.length > 0 ? contactRows[0] : null;

    // If the lookup is STILL erroring after a retry, don't guess. Ask Telnyx to
    // re-deliver the webhook (503) once the DB recovers, rather than spawning a
    // duplicate contact we'd have to merge back later.
    if (!contact && contactLookupFailed) {
      console.error("[incoming-sms] contact lookup failed after retry — requesting Telnyx redelivery instead of auto-creating. from=", from);
      return NextResponse.json({ status: "retry" }, { status: 503 });
    }

    // Route to the contact's owner; if no contact matched, default to the first
    // owner of the number (the auto-create below attaches the new contact there).
    const owningUserId: string | null = contact?.user_id || ownerIds[0] || null;

    // Step 3: If no contact exists but we know the owning user, auto-create one so the reply is captured.
    if (!contact && owningUserId) {
      const { data: newContact } = await supabase
        .from("contacts")
        .insert({
          user_id: owningUserId,
          first_name: "",
          last_name: "",
          phone: fromFormatted,
          email: "",
          lead_source: "inbound_sms",
          tags: ["inbound"],
          notes: `Auto-created from inbound SMS to ${toFormattedIn} on ${new Date().toISOString()}`,
          dnc: false,
        })
        .select("id, user_id, first_name, last_name, phone, dnc")
        .single();
      if (newContact) contact = newContact;
    }

    if (!contact) {
      // No owning user found and no matching contact — nothing we can route this to.
      console.warn("Inbound SMS dropped: no owning user for", to, "and no matching contact for", from);
      return NextResponse.json({ status: "ok" });
    }

    const bodyUpper = body.trim().toUpperCase();

    // Fetch user's opt-out settings
    const { data: profile } = await supabase
      .from("profiles")
      .select("opt_out_settings, a2p_registration, first_name, last_name, email, phone")
      .eq("id", contact.user_id)
      .single();

    const optSettings = normalizeOptOutSettings(profile?.opt_out_settings);
    const registration = profile?.a2p_registration || {};
    const companyName = registration.businessName || optSettings.companyName ||
      `${profile?.first_name || ""} ${profile?.last_name || ""}`.trim() || "Text2Sale";
    const responses = smsProgramResponses(companyName, registration.contactEmail || profile?.email || "", registration.contactPhone || profile?.phone || "");

    // CTIA / carrier-mandated opt-out keywords. These MUST be honored regardless
    // of what the user has configured — failing to honor STOP/END/QUIT/CANCEL/
    // UNSUBSCRIBE is a fast path to 10DLC suspension. Merge them with the user's
    // custom list so custom keywords still work, but the mandatory five always do.
    const MANDATORY_STOP = [...MANDATORY_OPT_OUT_KEYWORDS];
    const MANDATORY_HELP = ["HELP", "INFO"];
    const MANDATORY_START = ["START", "UNSTOP", "YES"];

    const stopKeywords = Array.from(
      new Set([...(optSettings.keywords || []), ...MANDATORY_STOP].map((k) => String(k).toUpperCase()))
    );
    const startKeywords = Array.from(
      new Set([...(optSettings.optInKeywords || []), ...MANDATORY_START].map((k) => String(k).toUpperCase()))
    );

    // Tolerant opt-out detection. Carriers (CTIA) require honoring STOP even
    // when it arrives with surrounding text, punctuation, or emoji — "STOP.",
    // "Please stop", "Stop texting me", "🛑 stop!!!" must all count. We strip
    // punctuation/emoji, then match the mandatory STOP keywords as whole words
    // anywhere in the message, plus the leading-token / exact match (which also
    // covers the user's custom keywords). For opt-IN we stay stricter (exact /
    // first-token only) because "YES" is too ambiguous to match mid-sentence.
    const normalizedWords = bodyUpper.replace(/[^A-Z0-9\s]+/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    const firstToken = normalizedWords[0] || "";
    const wordSet = new Set(normalizedWords);

    const isOptOut =
      stopKeywords.includes(bodyUpper) ||
      stopKeywords.includes(firstToken) ||
      MANDATORY_STOP.some((k) => wordSet.has(k)) ||
      // FCC standardized words incl. REVOKE and "OPT OUT" (effective 2026-11-25).
      isFccRevocationReply(body);
    // Opt-in keywords only mean "subscribe me again" from someone who has
    // opted out. A subscribed lead answering "Yes" to "still looking for
    // coverage?" was getting a "you're subscribed" auto-text and the reply
    // never reached the inbox flow or the AI.
    const isOptIn =
      !isOptOut && !!contact.dnc &&
      (startKeywords.includes(bodyUpper) || startKeywords.includes(firstToken));
    const isHelp =
      !isOptOut && !isOptIn &&
      (MANDATORY_HELP.includes(bodyUpper) || MANDATORY_HELP.includes(firstToken));

    // Record the inbound message into the contact's thread. The opt-out/opt-in
    // branches return early, so without this the actual STOP/START text would
    // never be saved — leaving no in-app compliance audit trail that we received
    // and honored the request. Finds-or-creates the conversation and inserts the
    // inbound row (mirrors the normal-message path below).
    //
    // replied_at drives the Inbox tab: a real reply sets it, an opt-out clears
    // it. Written on its own so a database without the column still saves the
    // message and the conversation preview.
    const markReplied = async (conversationId: string, replied: boolean) => {
      const { error: markError } = await supabase
        .from("conversations")
        .update({ replied_at: replied ? new Date().toISOString() : null })
        .eq("id", conversationId);
      if (markError) console.warn("[incoming-sms] could not mark reply:", markError.message);
    };
    const recordInbound = async (replied: boolean) => {
      const { data: convs } = await supabase
        .from("conversations").select("id, unread")
        .eq("contact_id", contact.id)
        .order("last_message_at", { ascending: false }).limit(1);
      let convId = convs && convs.length > 0 ? convs[0].id : null;
      if (!convId) {
        const { data: nc } = await supabase
          .from("conversations")
          .insert({
            user_id: contact.user_id, contact_id: contact.id,
            preview: body.slice(0, 100), unread: 1,
            last_message_at: new Date().toISOString(), from_number: toFormattedIn,
          })
          .select("id").single();
        convId = nc?.id || null;
      } else {
        await supabase.from("conversations").update({
          preview: body.slice(0, 100),
          unread: (Number(convs?.[0]?.unread) || 0) + 1,
          last_message_at: new Date().toISOString(),
        }).eq("id", convId);
      }
      if (convId) {
        await supabase.from("messages").insert({
          conversation_id: convId, direction: "inbound", body, status: "received",
        });
        await markReplied(convId, replied);
      }
    };

    // HELP is also carrier-mandated. Auto-reply with company + support info.
    // We do NOT mark DNC or change subscription state.
    if (isHelp) {
      await sendTelnyxReply(to, from, responses.help);
      await recordInbound(true);
      return NextResponse.json({ status: "ok" });
    }

    // The same person can sit in a workspace more than once (imported twice,
    // or saved in another format). STOP and START apply to the person, so
    // update every copy of their number in this workspace — otherwise a
    // campaign could still text a duplicate of someone who said STOP.
    const sameNumberContacts = () =>
      supabase.from("contacts").select("id").eq("user_id", contact.user_id).in("phone", phoneVariants);

    if (isOptOut) {
      // Always mark DNC on mandatory-opt-out keywords, regardless of the user's
      // autoMarkDnc toggle — that toggle can't override carrier rules.
      const { data: copies } = await sameNumberContacts();
      const ids = Array.from(new Set([contact.id, ...(copies || []).map((c) => c.id as string)]));
      await supabase.from("contacts").update({ dnc: true }).in("id", ids);
      await supabase
        .from("scheduled_messages")
        .update({ status: "cancelled" })
        .in("contact_id", ids)
        .eq("status", "pending");
      await recordInbound(false);
      // Always send a confirmation reply so the carrier sees compliance.
      await sendTelnyxReply(to, from, responses.optOut);
      return NextResponse.json({ status: "ok" });
    }

    if (isOptIn) {
      const { data: copies } = await sameNumberContacts();
      const ids = Array.from(new Set([contact.id, ...(copies || []).map((c) => c.id as string)]));
      await supabase.from("contacts").update({ dnc: false }).in("id", ids);
      await recordInbound(true);
      await sendTelnyxReply(to, from, responses.optIn);
      return NextResponse.json({ status: "ok" });
    }

    // Find or create conversation.
    // Use .limit(1) (not .single()) so we still match when duplicate conversations
    // exist — otherwise .single() errors out and we silently create yet another one.
    // Reuse the most recently-active conversation for this contact so every inbound
    // message from the same number lands in the same thread.
    const { data: existingConvs } = await supabase
      .from("conversations")
      .select("id")
      .eq("contact_id", contact.id)
      .order("last_message_at", { ascending: false })
      .limit(1);

    let conversation: { id: string } | null =
      existingConvs && existingConvs.length > 0 ? existingConvs[0] : null;

    if (!conversation) {
      const { data: newConv } = await supabase
        .from("conversations")
        .insert({
          user_id: contact.user_id,
          contact_id: contact.id,
          preview: body.slice(0, 100),
          unread: 1,
          last_message_at: new Date().toISOString(),
          // Stick the conversation to whichever of the user's numbers received
          // this message — replies will default to going out on the same line.
          from_number: toFormattedIn,
        })
        .select("id")
        .single();
      conversation = newConv;
    } else {
      // Backfill from_number on older conversations that don't have it set yet,
      // and INCREMENT unread (not reset to 1) so a contact who fires several
      // unanswered replies shows the true count instead of always 1.
      const { data: existing } = await supabase
        .from("conversations")
        .select("from_number, unread")
        .eq("id", conversation.id)
        .single();
      const update: Record<string, unknown> = {
        preview: body.slice(0, 100),
        unread: (Number(existing?.unread) || 0) + 1,
        last_message_at: new Date().toISOString(),
      };
      if (!existing?.from_number) update.from_number = toFormattedIn;
      await supabase.from("conversations").update(update).eq("id", conversation.id);
    }

    if (conversation) {
      await supabase.from("messages").insert({
        conversation_id: conversation.id,
        direction: "inbound",
        body,
        status: "received",
      });
      await markReplied(conversation.id, true);

      // Inbound SMS is free to the customer. Telnyx/provider inbound charges
      // are a Text2Sale cost and are never deducted from the customer wallet.

      // Stop any "ghost-chase" workflows this contact is in — they responded,
      // so the drip should halt. Only cancels steps that opted into
      // cancel_on_reply (manual user-scheduled messages stay put).
      await supabase
        .from("scheduled_messages")
        .update({ status: "cancelled" })
        .eq("contact_id", contact.id)
        .eq("status", "pending")
        .eq("cancel_on_reply", true);

      // Update campaign reply count
      const { data: campaignContact } = await supabase
        .from("contacts")
        .select("campaign")
        .eq("id", contact.id)
        .single();

      if (campaignContact?.campaign) {
        const { data: campaign } = await supabase
          .from("campaigns")
          .select("id, replies")
          .eq("name", campaignContact.campaign)
          .eq("user_id", contact.user_id)
          .single();

        if (campaign) {
          await supabase
            .from("campaigns")
            .update({ replies: (campaign.replies || 0) + 1 })
            .eq("id", campaign.id);
        }
      }
    }

    // AI Auto-Reply — triggers if EITHER:
    //   1. Full AI is on (ai_auto_reply on profile) → replies to ALL conversations
    //   2. Per-conversation AI is on (ai_enabled on conversation) → replies to just this one
    if (conversation) {
      try {
        const { data: aiProfile } = await supabase
          .from("profiles")
          .select("ai_plan, free_ai_plan, plan, email, subscription_status, free_subscription, ai_auto_reply, wallet_balance")
          .eq("id", contact.user_id)
          .single();

        // Check per-conversation AI flag
        const { data: convData } = await supabase
          .from("conversations")
          .select("ai_enabled")
          .eq("id", conversation.id)
          .single();

        // AI text replies are a texting feature: Text or Complete plans only.
        const aiAccess = !!aiProfile && hasAiAccess(aiProfile) && canText(aiProfile);
        const globalAi = aiAccess && aiProfile?.ai_auto_reply;
        const perConvAi = aiAccess && convData?.ai_enabled;

        // Context-aware decline filter.
        //
        // A bare "No" means very different things depending on where we are
        // in the conversation:
        //   - First reply after our initial outreach: lead isn't interested.
        //     Skip the AI so we don't look tone-deaf chasing a hard no.
        //   - Reply to a qualifying question ("do you take any medications?",
        //     "what's your situation?"): "No" / "Lost coverage" / etc. is
        //     legitimate context a human agent would run with. Let the AI
        //     handle it and book the appointment.
        //
        // Formal opt-outs (STOP, UNSUBSCRIBE, CANCEL, END, QUIT) are already
        // matched earlier in this webhook and mark DNC, so they never reach
        // this branch.
        const { count: inboundCount } = await supabase
          .from("messages")
          .select("id", { count: "exact", head: true })
          .eq("conversation_id", conversation.id)
          .eq("direction", "inbound");

        const isFirstInbound = (inboundCount ?? 0) <= 1;
        if (isFirstInbound && shouldAiSkipReply(body)) {
          // Flag the conversation so the dashboard can show a "AI skipped —
          // looks like a decline" chip. Otherwise the UI gives no signal
          // that the AI made a deliberate choice not to reply.
          await supabase
            .from("conversations")
            .update({ ai_skipped_reason: "decline_response" })
            .eq("id", conversation.id);
          return NextResponse.json({ status: "ok", aiSkipped: "decline_response" });
        }

        // Fresh inbound from an engaged lead — clear any stale skip flag so
        // it doesn't linger past the point it was relevant.
        await supabase
          .from("conversations")
          .update({ ai_skipped_reason: null })
          .eq("id", conversation.id);

        if (aiAccess && (globalAi || perConvAi)) {
          const balance = await spendableBalance(supabase, contact.user_id, aiProfile.wallet_balance);
          if (balance >= 0.025) {
            // Runs after the webhook response via after(): a bare promise could
            // be cut off when the serverless function froze, which looked like
            // "the AI just didn't respond".
            const origin = req.headers.get("x-forwarded-proto") === "https"
              ? `https://${req.headers.get("host")}`
              : `http://${req.headers.get("host")}`;
            // Use the internal-webhook shared secret instead of a user
            // JWT — webhooks don't have one. /api/ai-reply accepts this
            // via authenticateOrInternal(). If the secret isn't set in
            // env, the AI auto-reply just won't fire (intended — don't
            // want anonymous access to ai-reply).
            const internalSecret = process.env.INTERNAL_WEBHOOK_SECRET;
            if (internalSecret) {
              after(() => fetch(`${origin}/api/ai-reply`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Internal-Webhook": internalSecret,
                  "X-Acting-User": contact.user_id,
                },
                body: JSON.stringify({
                  userId: contact.user_id,
                  conversationId: conversation.id,
                  contactId: contact.id,
                  sendReply: true,
                }),
              })
                .then(async (res) => {
                  // Surface non-OK responses (auth, missing ANTHROPIC_API_KEY,
                  // scrubbed-empty reply) instead of failing silently, which
                  // looked like "the AI just didn't respond."
                  if (!res.ok) {
                    const t = await res.text().catch(() => "");
                    console.error(`[incoming-sms] AI auto-reply call failed (${res.status}): ${t.slice(0, 200)}`);
                  }
                })
                .catch((err) => console.error("AI auto-reply fire-and-forget error:", err)));
            } else {
              console.warn(
                "[incoming-sms] AI auto-reply skipped — set INTERNAL_WEBHOOK_SECRET env var to enable."
              );
            }
          }
        }
      } catch (err) {
        console.error("AI auto-reply check error:", err);
      }
    }

    return NextResponse.json({ status: "ok" });
  } catch (error) {
    console.error("Incoming SMS webhook error:", error);
    return NextResponse.json({ status: "ok" });
  }
}

// Helper to send reply via Telnyx
async function sendTelnyxReply(from: string, to: string, text: string) {
  await fetch("https://api.telnyx.com/v2/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from, to, text, type: "SMS",
      ...(messagingProfileId ? { messaging_profile_id: messagingProfileId } : {}),
    }),
  });
}

// Handle Telnyx delivery receipts (message.finalized)
async function handleDeliveryReceipt(eventPayload: Record<string, unknown>) {
  const supabase = createClient(supabaseUrl, supabaseKey);
  try {
    const toArr = eventPayload?.to as Array<{ phone_number?: string; status?: string }> | undefined;
    const to = toArr?.[0]?.phone_number || "";
    const telnyxStatus = toArr?.[0]?.status || "";

    if (!to || !telnyxStatus) {
      return NextResponse.json({ status: "ok" });
    }

    // Map Telnyx status: delivered, sent, sending_failed, delivery_failed, delivery_unconfirmed
    const mappedStatus = telnyxStatus === "delivered" ? "delivered"
      : (telnyxStatus === "sending_failed" || telnyxStatus === "delivery_failed") ? "failed"
      : "sent";

    const errors = (eventPayload?.errors as Array<{ code?: string }>) || [];
    const updateData: Record<string, unknown> = { status: mappedStatus };
    if (errors.length > 0) updateData.error_code = errors[0]?.code || "";

    // 1) Preferred match: the exact message by the Telnyx message id we store at
    //    send time. Accurate even for contacts with many outbound messages.
    const telnyxMessageId = (eventPayload?.id as string) || "";
    if (telnyxMessageId) {
      const { data: byId } = await supabase
        .from("messages")
        .select("id")
        .eq("telnyx_message_id", telnyxMessageId)
        .limit(1)
        .maybeSingle();
      if (byId) {
        await supabase.from("messages").update(updateData).eq("id", byId.id);
        return NextResponse.json({ status: "ok" });
      }
    }

    // 2) Fallback (messages sent before the id was stored): match by recipient
    //    phone. CRITICAL: include the BARE 10-digit form — that's how contacts
    //    are actually stored — and use .in() (the old .or() both omitted the
    //    bare form AND broke on the parentheses in the formatted variant, which
    //    is why every message was stuck at "sent").
    const toDigits = to.replace(/\D/g, "");
    const toNormalized = toDigits.startsWith("1") ? toDigits.slice(1) : toDigits;
    const toFormatted = `(${toNormalized.slice(0, 3)}) ${toNormalized.slice(3, 6)}-${toNormalized.slice(6)}`;
    const phoneVariants = [toNormalized, toFormatted, `+1${toNormalized}`, `1${toNormalized}`, toDigits, to];

    const { data: contacts } = await supabase
      .from("contacts")
      .select("id")
      .in("phone", phoneVariants)
      .limit(1);

    if (!contacts || contacts.length === 0) return NextResponse.json({ status: "ok" });

    const { data: conversation } = await supabase
      .from("conversations").select("id").eq("contact_id", contacts[0].id)
      .order("last_message_at", { ascending: false }).limit(1).maybeSingle();

    if (!conversation) return NextResponse.json({ status: "ok" });

    const { data: message } = await supabase
      .from("messages")
      .select("id")
      .eq("conversation_id", conversation.id)
      .eq("direction", "outbound")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (message) {
      await supabase.from("messages").update(updateData).eq("id", message.id);
    }

    return NextResponse.json({ status: "ok" });
  } catch (error) {
    console.error("Delivery receipt error:", error);
    return NextResponse.json({ status: "ok" });
  }
}
