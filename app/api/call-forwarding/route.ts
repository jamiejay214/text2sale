import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { authenticateWorkspace as authenticate } from "@/lib/workspace-auth";
import { toE164 } from "@/lib/browser-calls";
import { CALL_RATE_FORWARD_PER_MIN } from "@/lib/call-pricing";
import type { OwnedNumber } from "@/lib/types";
import { flagsFor, modeOf, NUMBER_MODES, usesCell, type NumberMode } from "@/lib/number-routing";

// ─── /api/call-forwarding ─────────────────────────────────────────────────
// GET   → { available, enabled, number, ratePerMinute, numbers: [{ number, alias, mode, aiAnswers }] }
// PATCH → { number?, route?: { number, mode }, enabled?, aiAnswers?: { number, on } }
// `number` is the cell calls forward to (shared by all business numbers).
// `route` picks how one business number's calls are handled
// (lib/number-routing.ts): AI receptionist, AI then cell, cell, or browser.
// `enabled` and `aiAnswers` are the older account-wide switches.
// When on, inbound calls the AI receptionist isn't taking ring this cell
// instead of the browser (lib/call-routing.ts). The setting is stored on
// each of the account's numbers in profiles.owned_numbers, so it needs no
// database migration. Scoped to the signed-in user.

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

function current(numbers: OwnedNumber[]) {
  const withSetting = numbers.find((n) => n.forwardTo) || numbers[0];
  return {
    enabled: numbers.some((n) => n.forwardEnabled),
    number: withSetting?.forwardTo || "",
    numbers: numbers.map((n) => ({ number: n.number, alias: n.alias || "", mode: modeOf(n), aiAnswers: !n.aiOff })),
  };
}

async function load(userId: string) {
  const db = createClient(supabaseUrl, supabaseKey);
  const { data, error } = await db.from("profiles").select("owned_numbers").eq("id", userId).maybeSingle();
  const numbers = (Array.isArray(data?.owned_numbers) ? data.owned_numbers : []) as OwnedNumber[];
  return { db, numbers, error };
}

export async function GET(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) return auth.response;
  const { numbers, error } = await load(auth.user.id);
  if (error) return NextResponse.json({ available: false, error: "Could not load call forwarding." }, { status: 503 });
  if (!numbers.length) {
    return NextResponse.json({ available: false, error: "Connect a business number to use call forwarding." });
  }
  return NextResponse.json({ available: true, ...current(numbers), ratePerMinute: CALL_RATE_FORWARD_PER_MIN });
}

export async function PATCH(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) return auth.response;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const { db, numbers, error } = await load(auth.user.id);
  if (error) return NextResponse.json({ error: "Could not load call forwarding." }, { status: 503 });
  if (!numbers.length) return NextResponse.json({ error: "Connect a business number to use call forwarding." }, { status: 409 });

  const now = current(numbers);
  let number: string | null = now.number || null;
  if ("number" in body) {
    const raw = String(body.number || "").trim();
    if (!raw) {
      number = null;
    } else {
      const e164 = toE164(raw);
      if (!e164) return NextResponse.json({ error: "Enter a 10-digit US phone number." }, { status: 400 });
      if (numbers.some((n) => toE164(n.number) === e164)) {
        return NextResponse.json({ error: "Forward to your cell, not to your Text2Sale number — that would loop the call." }, { status: 400 });
      }
      number = e164;
    }
  }
  if ("enabled" in body && typeof body.enabled !== "boolean") return NextResponse.json({ error: "Invalid setting value." }, { status: 400 });
  if (body.enabled === true && !number) return NextResponse.json({ error: "Add the number to forward calls to first." }, { status: 400 });

  // One number's choice.
  let route: { number: string; mode: NumberMode } | null = null;
  if ("route" in body) {
    const r = body.route as { number?: unknown; mode?: unknown } | null;
    const target = toE164(String(r?.number || ""));
    const mode = String(r?.mode || "") as NumberMode;
    if (!target || !NUMBER_MODES.includes(mode) || !numbers.some((n) => toE164(n.number) === target)) {
      return NextResponse.json({ error: "Pick one of your business numbers and how its calls are answered." }, { status: 400 });
    }
    if (usesCell(mode) && !number) return NextResponse.json({ error: "Save your cell number first, then choose to forward to it." }, { status: 400 });
    route = { number: target, mode };
  }
  let aiToggle: { number: string; on: boolean } | null = null;
  if ("aiAnswers" in body) {
    const a = body.aiAnswers as { number?: unknown; on?: unknown } | null;
    const target = toE164(String(a?.number || ""));
    if (!target || typeof a?.on !== "boolean" || !numbers.some((n) => toE164(n.number) === target)) {
      return NextResponse.json({ error: "Pick one of your business numbers." }, { status: 400 });
    }
    aiToggle = { number: target, on: a.on };
  }

  const updated = numbers.map((n) => {
    const own = toE164(n.number);
    let next: OwnedNumber = { ...n, forwardTo: number };
    if (typeof body.enabled === "boolean") next.forwardEnabled = body.enabled;
    if (route && own === route.number) next = { ...next, ...flagsFor(route.mode) };
    if (aiToggle && own === aiToggle.number) next.aiOff = !aiToggle.on;
    // No cell saved: nothing can forward.
    if (!number) next.forwardEnabled = false;
    return next;
  });
  const { error: saveError } = await db.from("profiles").update({ owned_numbers: updated }).eq("id", auth.user.id);
  if (saveError) return NextResponse.json({ error: "Could not save call forwarding." }, { status: 500 });
  return NextResponse.json({ ...current(updated), number: number || "", ratePerMinute: CALL_RATE_FORWARD_PER_MIN });
}
