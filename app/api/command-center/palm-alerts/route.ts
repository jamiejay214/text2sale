import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { palmClient } from "@/lib/palm-supabase";
import { sendAdminAlertSMS } from "@/lib/admin-alert";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Turns new Palm & Polish Cleaning quote requests (stored in Palm & Polish's
// own Supabase project, table quote_requests) into Command Center alerts and
// a text to the owner's cell. Runs every minute via Vercel cron. event_key is
// unique, so overlapping runs and the 2-day look-back never alert twice.

const LOOKBACK_MS = 2 * 24 * 3600 * 1000;

const SERVICE_LABEL: Record<string, string> = {
  standard: "Standard cleaning",
  deep: "Deep cleaning",
  move: "Move-in/out",
  construction: "Post-construction",
};

const clean = (v: unknown, n = 80) =>
  typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().slice(0, n) : "";

function fmtPhone(p: string) {
  const d = p.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const palm = palmClient();
  if (!palm) return NextResponse.json({ configured: false });

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const since = new Date(Date.now() - LOOKBACK_MS).toISOString();

  const { data, error } = await palm
    .from("quote_requests")
    .select("*")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) {
    return NextResponse.json({ error: "Palm & Polish data is temporarily unavailable." }, { status: 503 });
  }

  let sent = 0;
  for (const q of data || []) {
    const name = clean(q.name, 60) || "New request";
    const commercial = q.client_type === "commercial";
    const what = commercial
      ? ["Commercial", clean(q.facility, 50), q.facility_sqft ? `${clean(q.facility_sqft, 12)} sq ft` : "", clean(q.visits, 30)]
      : [
          SERVICE_LABEL[clean(q.service, 20)] || "Home cleaning",
          q.bedrooms ? `${clean(q.bedrooms, 4)} bd` : "",
          q.bathrooms ? `${clean(q.bathrooms, 4)} ba` : "",
          q.sqft ? `${clean(q.sqft, 8)} sq ft` : "",
          clean(q.frequency, 20),
          q.estimate_shown ? `est. ${clean(q.estimate_shown, 12)}` : "",
        ];
    const bits = [
      what.filter(Boolean).join(", "),
      clean(q.location, 60),
      q.phone ? fmtPhone(clean(q.phone, 30)) : "",
      clean(q.email, 80),
      q.notes ? `Notes: ${clean(q.notes, 110)}` : "",
    ].filter(Boolean);
    const title = `🧽 Palm & Polish ${commercial ? "commercial" : "home"} quote: ${name}`;

    try {
      const { data: rows } = await db
        .from("command_notifications")
        .upsert(
          { event_key: `palm-quote-${q.id}`, kind: "signup", title: title.slice(0, 120), body: bits.join(" · ").slice(0, 300), url: "/command?biz=palmpolish" },
          { onConflict: "event_key", ignoreDuplicates: true },
        )
        .select("id");
      // Only the run that created the alert texts the owner, so texts never repeat.
      if (Array.isArray(rows) && rows.length > 0) {
        sent++;
        await sendAdminAlertSMS(`${title}\n${bits.join("\n")}`).catch(() => {});
      }
    } catch {
      // Best-effort: an alert failure must never break the cron.
    }
  }

  return NextResponse.json({ quotes: data?.length ?? 0, alerted: sent });
}
