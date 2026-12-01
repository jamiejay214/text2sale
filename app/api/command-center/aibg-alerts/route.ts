import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyCommand } from "@/lib/command-notify";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Turns new AI Business Growth form submissions and purchases (stored in the
// ABG Supabase project) into Command Center alerts with the person's details.
// Runs every minute via Vercel cron. event_key is unique, so overlapping runs
// and the 2-day look-back never alert twice for the same lead or sale.

const LOOKBACK_MS = 2 * 24 * 3600 * 1000;

const SOURCE_LABEL: Record<string, string> = {
  free_evaluation_form: "Free evaluation",
  opportunity_scan: "AI Opportunity Scan",
  service_request: "Service request",
  strategy_session: "Strategy session",
  newsletter: "Newsletter",
  service_order: "Paid order details",
};

const clean = (v: unknown, n = 80) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

function fmtPhone(p: string) {
  const d = p.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const abgUrl = process.env.ABG_SUPABASE_URL;
  const abgKey = process.env.ABG_SERVICE_ROLE_KEY;
  if (!abgUrl || !abgKey) return NextResponse.json({ configured: false });

  const abg = createClient(abgUrl, abgKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const since = new Date(Date.now() - LOOKBACK_MS).toISOString();

  const [leads, sales, subs] = await Promise.all([
    abg.from("website_leads")
      .select("id,created_at,name,email,phone,company,industry,team_size,struggling_with,source")
      .gte("created_at", since).order("created_at", { ascending: true }).limit(200),
    abg.from("website_purchases")
      .select("id,created_at,plan,detail")
      .gte("created_at", since).order("created_at", { ascending: true }).limit(200),
    abg.from("website_subscribers")
      .select("id,created_at,email,source")
      .gte("created_at", since).order("created_at", { ascending: true }).limit(200),
  ]);
  if (leads.error || sales.error || subs.error) {
    return NextResponse.json({ error: "AI Business Growth data is temporarily unavailable." }, { status: 503 });
  }

  for (const l of leads.data || []) {
    const name = clean(l.name, 60) || "New lead";
    const kind = SOURCE_LABEL[clean(l.source, 40)] || "Website form";
    const bits = [
      clean(l.company, 60),
      clean(l.industry, 40),
      l.team_size ? `team ${clean(l.team_size, 10)}` : "",
      l.phone ? fmtPhone(clean(l.phone, 30)) : "",
      clean(l.email, 80),
      l.struggling_with ? `Needs: ${clean(l.struggling_with, 110)}` : "",
    ].filter(Boolean);
    await notifyCommand(db, {
      eventKey: `aibg-lead-${l.id}`,
      kind: "signup",
      title: `🎯 AI Business Growth lead · ${kind}: ${name}`,
      body: bits.join(" · "),
      url: "/command?biz=aibusinessgrowth",
    });
  }

  for (const s of sales.data || []) {
    await notifyCommand(db, {
      eventKey: `aibg-sale-${s.id}`,
      kind: "payment",
      title: `💰 AI Business Growth sale: ${clean(s.plan, 60) || "Purchase"}`,
      body: clean(s.detail, 280) || "A customer completed checkout on aibusinessgrowth.net.",
      url: "/command?biz=aibusinessgrowth",
    });
  }

  for (const n of subs.data || []) {
    const page = clean(n.source, 80).replace(/^newsletter:/, "");
    await notifyCommand(db, {
      eventKey: `aibg-sub-${n.id}`,
      kind: "signup",
      title: `📬 AI Business Growth newsletter signup`,
      body: [clean(n.email, 80), page ? `from ${page}` : ""].filter(Boolean).join(" · "),
      url: "/command?biz=aibusinessgrowth",
    });
  }

  return NextResponse.json({ leads: leads.data?.length ?? 0, sales: sales.data?.length ?? 0, subscribers: subs.data?.length ?? 0 });
}
