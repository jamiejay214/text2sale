import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { palmClient } from "@/lib/palm-supabase";
import { sendAdminAlertSMS } from "@/lib/admin-alert";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Turns new Palm & Polish Cleaning quote requests (stored in Palm & Polish's
// own Supabase project, table quote_requests) into Command Center alerts and
// a text to the owner's cell. Also texts the owner when someone new is on the
// website (see textNewVisitors). Runs every minute via Vercel cron. event_key is
// unique, so overlapping runs and the 2-day look-back never alert twice.

const LOOKBACK_MS = 2 * 24 * 3600 * 1000;

// Alerts come from the Palm & Polish line, (813) 538-1108, the number that
// forwards calls to the owner's cell.
const PALM_FROM = "8135381108";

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
        await sendAdminAlertSMS(`${title}\n${bits.join("\n")}`, PALM_FROM).catch(() => {});
      }
    } catch {
      // Best-effort: an alert failure must never break the cron.
    }
  }

  const bookings = await alertNewBookings(palm, db, since).catch((e) => {
    console.error("[palm-alerts] bookings failed:", e);
    return 0;
  });
  const visitors = await textNewVisitors(palm, db).catch((e) => {
    console.error("[palm-alerts] visitors failed:", e);
    return 0;
  });
  return NextResponse.json({ quotes: data?.length ?? 0, alerted: sent, bookings_alerted: bookings, visitors_texted: visitors });
}

type AlertRow = { event_key: string; kind: string; title: string; body: string; url: string };

// Claims an alert in command_notifications. True only for the run that created
// it, so overlapping cron runs never alert twice.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function claim(db: any, row: AlertRow): Promise<boolean> {
  const { data, error } = await db
    .from("command_notifications")
    .upsert({ ...row, title: row.title.slice(0, 120), body: row.body.slice(0, 300) }, { onConflict: "event_key", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(`claim ${row.event_key}: ${error.message}`);
  return Array.isArray(data) && data.length > 0;
}

// ---- New online bookings (palmpolishcleaningco.com/book, Stripe) -------------
// Alerts once the card is saved. Before this, a booking only sent an email,
// and only if the customer stayed on the confirmation page.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function alertNewBookings(palm: any, db: any, since: string): Promise<number> {
  const { data, error } = await palm
    .from("bookings")
    .select("id,ref,status,clean_date,arrival_window,name,phone,email,city,service,bedrooms,bathrooms,frequency,price,deposit_paid")
    .gte("created_at", since)
    .in("status", ["booked", "paid", "charge_failed"])
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) throw new Error(`bookings: ${error.message}`);
  let n = 0;
  for (const b of (data || []) as Record<string, unknown>[]) {
    const title = `📅 Palm & Polish BOOKING ${clean(b.ref, 20)}: ${clean(b.name, 60) || "New customer"}`;
    const deposit = Number(b.deposit_paid) > 0 ? ` (deposit $${Number(b.deposit_paid).toFixed(2)} paid)` : "";
    const bits = [
      [clean(b.clean_date, 12), clean(b.arrival_window, 30)].filter(Boolean).join(", "),
      [SERVICE_LABEL[clean(b.service, 20)] || "Cleaning", b.bedrooms ? `${clean(b.bedrooms, 4)} bd` : "", b.bathrooms ? `${clean(b.bathrooms, 4)} ba` : "", clean(b.frequency, 20)]
        .filter(Boolean)
        .join(", "),
      `$${Number(b.price || 0).toFixed(2)}${deposit}`,
      clean(b.city, 40),
      b.phone ? fmtPhone(clean(b.phone, 30)) : "",
      clean(b.email, 80),
    ].filter(Boolean);
    try {
      if (await claim(db, { event_key: `palm-booking-${b.id}`, kind: "signup", title, body: bits.join(" · "), url: "/command?biz=palmpolish" })) {
        n++;
        await sendAdminAlertSMS(`${title}\n${bits.join("\n")}\nDetails: palmpolishcleaningco.com/admin`, PALM_FROM).catch(() => {});
      }
    } catch (e) {
      console.error("[palm-alerts]", e);
    }
  }
  return n;
}

// ---- "Someone is on your website" texts --------------------------------------
// Reads new visits from Palm's own visitor tracker (site_sessions, written by
// palmpolishcleaningco.com/api/track, which already drops bots and the owner's
// own devices). Each visit is claimed as a "visit" row in command_notifications,
// so a visit is texted once even if cron runs overlap. Several new visitors in one minute go
// out as one text.
const VISIT_FRESH_MS = 10 * 60 * 1000;
const PAGE_LABEL = (p: string) => {
  const path = (p || "/").split("?")[0];
  if (path === "/") return "home page";
  if (path.startsWith("/book")) return "booking page";
  if (path.startsWith("/quote")) return "quote page";
  return path.replace(/^\/|\/$/g, "").split("/").pop()!.replace(/-/g, " ") + " page";
};
function visitSource(v: Record<string, unknown>) {
  const ad = clean(v.ad_click, 20);
  if (ad === "facebook") return "a Facebook/Instagram ad";
  if (ad === "google") return "a Google ad";
  const utm = clean(v.utm_source, 40);
  if (utm) return utm;
  const ref = clean(v.referrer_domain, 60);
  if (/google\./.test(ref)) return "Google search";
  if (/bing\./.test(ref)) return "Bing";
  if (/facebook|fb\./.test(ref)) return "Facebook";
  if (/instagram/.test(ref)) return "Instagram";
  return ref || "direct";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function textNewVisitors(palm: any, db: any): Promise<number> {
  const fresh = new Date(Date.now() - VISIT_FRESH_MS).toISOString();
  const { data: rows, error } = await palm
    .from("site_sessions")
    .select("id,city,region,device,visit_number,landing_page,utm_source,referrer_domain,ad_click")
    .gte("started_at", fresh)
    .order("started_at", { ascending: true })
    .limit(50);
  if (error) throw new Error(`site_sessions: ${error.message}`);
  // Visits older than the window are never texted (e.g. right after this goes live).
  // Each visit is claimed in command_notifications (so it also shows in the
  // Command Center feed) and texted only by the run that claimed it.
  const data: Record<string, unknown>[] = [];
  for (const v of (rows || []) as Record<string, unknown>[]) {
    const where = [clean(v.city, 40), clean(v.region, 4)].filter(Boolean).join(", ") || "somewhere";
    const ok = await claim(db, {
      event_key: `palm-visit-${clean(v.id, 64)}`,
      kind: "visit",
      title: "New Palm & Polish website visit",
      body: `${where} · ${visitSource(v)} · ${clean(v.landing_page, 120) || "/"}`,
      url: "/command?biz=palmpolish",
    }).catch((e) => {
      console.error("[palm-alerts]", e);
      return false;
    });
    if (ok) data.push(v);
  }
  if (data.length === 0) return 0;
  const lines = data.slice(0, 5).map((v) => {
    const where = [clean(v.city, 40), clean(v.region, 4)].filter(Boolean).join(", ") || "somewhere";
    const dev = clean(v.device, 12).toLowerCase() || "device";
    const returning = Number(v.visit_number) > 1 ? ` (visit #${v.visit_number})` : "";
    return `• ${where} on ${dev}${returning}, from ${visitSource(v)}, on the ${PAGE_LABEL(clean(v.landing_page, 200))}`;
  });
  const more = data.length > 5 ? `\n+ ${data.length - 5} more` : "";
  const head = data.length === 1 ? "👀 Someone is on palmpolishcleaningco.com right now" : `👀 ${data.length} people just came to palmpolishcleaningco.com`;
  await sendAdminAlertSMS(`${head}\n${lines.join("\n")}${more}\nSee them: palmpolishcleaningco.com/admin/#visitors`, PALM_FROM).catch(() => {});
  return data.length;
}
