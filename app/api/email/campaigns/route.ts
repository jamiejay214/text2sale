import { NextRequest, NextResponse } from "next/server";
import { authenticateWorkspace } from "@/lib/workspace-auth";
import { db } from "@/lib/email-campaigns";
import { EMAIL_RATE, MAX_EMAIL_BODY } from "@/lib/email-content";
import { normalizeDesign } from "@/lib/email-design";
import { audienceSummary, normalizeAudience } from "@/lib/email-queue";

// List email campaigns, describe an audience, list the lead lists and tags to
// pick from, and save a draft (or update the draft being edited, by id; only
// drafts can change).

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function GET(req: NextRequest) {
  const auth = await authenticateWorkspace(req);
  if (!auth.ok) return auth.response;
  const userId = auth.user.id;
  const database = db();
  const params = req.nextUrl.searchParams;
  const audience = params.get("audience");
  if (audience !== null) {
    let parsed: unknown = null;
    try {
      parsed = audience ? JSON.parse(audience) : null;
    } catch {
      return NextResponse.json({ error: "Invalid audience." }, { status: 400 });
    }
    const summary = await audienceSummary(database, userId, normalizeAudience(parsed));
    return NextResponse.json({ willReceive: summary.receive.length, unsubscribed: summary.unsubscribed, bounced: summary.bounced, rate: EMAIL_RATE });
  }
  if (params.get("groups") !== null) {
    // Lead lists, tags and lead sources among contacts that have an email
    // address, plus uploaded files (matched to contacts by phone when used).
    const lists = new Map<string, number>();
    const tags = new Map<string, number>();
    const sources = new Map<string, number>();
    for (let from = 0; ; from += 1000) {
      const { data } = await database.from("contacts").select("campaign, tags, lead_source").eq("user_id", userId).like("email", "%@%").order("id", { ascending: true }).range(from, from + 999);
      for (const c of data || []) {
        if (c.campaign) lists.set(c.campaign, (lists.get(c.campaign) || 0) + 1);
        const source = String(c.lead_source || "").trim();
        if (source) sources.set(source, (sources.get(source) || 0) + 1);
        for (const t of Array.isArray(c.tags) ? c.tags : []) if (typeof t === "string" && t) tags.set(t, (tags.get(t) || 0) + 1);
      }
      if (!data || data.length < 1000) break;
    }
    const { data: files } = await database.from("csv_uploads").select("id, file_name, total_rows, uploaded_at").eq("user_id", userId).order("uploaded_at", { ascending: false }).limit(100);
    const sorted = (m: Map<string, number>, max = 100) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([name, count]) => ({ name, count }));
    return NextResponse.json({
      lists: sorted(lists),
      tags: sorted(tags),
      sources: sorted(sources, 300),
      // Rows in the file: duplicates of existing contacts still match, so "added" would undercount.
      uploads: (files || []).map((f: { id: string; file_name: string; total_rows: number; uploaded_at: string }) => ({ id: f.id, name: f.file_name, count: f.total_rows || 0, uploadedAt: f.uploaded_at })),
    });
  }
  const [{ data }, { data: stats }] = await Promise.all([
    database
      .from("email_campaigns")
      .select("id, name, subject, preview_text, body, design, audience, sender_id, status, pause_reason, recipients, sent, failed, skipped, cost, scheduled_at, local_time, hourly_limit, sent_at, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50),
    database.rpc("email_campaign_stats", { p_user_id: userId }),
  ]);
  // Delivery results per campaign (from Telnyx events), and the account's overall sender health.
  type Stats = { campaign_id: string; sent: number; delivered: number; bounced: number; complained: number; opened: number; clicked: number };
  const byCampaign = new Map<string, Stats>(((stats || []) as Stats[]).map((r) => [r.campaign_id, r]));
  const empty = { sent: 0, delivered: 0, bounced: 0, complained: 0, opened: 0, clicked: 0 };
  const results = (id: string) => {
    const r = byCampaign.get(id);
    return r ? { sent: Number(r.sent), delivered: Number(r.delivered), bounced: Number(r.bounced), complained: Number(r.complained), opened: Number(r.opened), clicked: Number(r.clicked) } : empty;
  };
  const health = [...byCampaign.keys()].map(results).reduce((a, r) => ({
    sent: a.sent + r.sent, delivered: a.delivered + r.delivered, bounced: a.bounced + r.bounced, complained: a.complained + r.complained, opened: a.opened + r.opened, clicked: a.clicked + r.clicked,
  }), empty);
  return NextResponse.json({ campaigns: (data || []).map((c: { id: string }) => ({ ...c, results: results(c.id) })), health, rate: EMAIL_RATE });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateWorkspace(req);
  if (!auth.ok) return auth.response;
  const body = await req.json().catch(() => ({}));
  // Who an audience reaches, sent in the body because a list of picked leads
  // is too long for a URL.
  if (body.action === "summary") {
    const summary = await audienceSummary(db(), auth.user.id, normalizeAudience(body.audience));
    return NextResponse.json({ willReceive: summary.receive.length, unsubscribed: summary.unsubscribed, bounced: summary.bounced, rate: EMAIL_RATE });
  }
  const row = {
    user_id: auth.user.id,
    name: text(body.name, 120),
    subject: text(body.subject, 200),
    preview_text: text(body.previewText, 200),
    body: text(body.body, MAX_EMAIL_BODY),
    audience: normalizeAudience(body.audience),
    design: body.design && typeof body.design === "object" ? normalizeDesign(body.design) : null,
  };
  // The sending address this campaign goes out from (one of this account's).
  const senderId = text(body.senderId, 64) || null;
  if (senderId) {
    const { data: own } = await db().from("email_senders").select("id").eq("id", senderId).eq("user_id", auth.user.id).maybeSingle();
    if (!own) return NextResponse.json({ error: "Pick one of your sending addresses." }, { status: 400 });
  }
  const saved = { ...row, sender_id: senderId };
  if (row.design?.pictureUrl) {
    const prefix = db().storage.from("email-campaign-images").getPublicUrl(auth.user.id + "/").data.publicUrl;
    if (!row.design.pictureUrl.startsWith(prefix) || !/^[0-9a-f-]{36}\.jpg$/i.test(row.design.pictureUrl.slice(prefix.length))) {
      return NextResponse.json({error:"Upload the picture in this workspace before saving."},{status:400});
    }
  }
  if (!row.name || !row.subject || (!row.body && !row.design?.headline && !row.design?.pictureUrl)) {
    return NextResponse.json({ error: "Add a campaign name, subject and message." }, { status: 400 });
  }
  const id = text(body.id, 64);
  const { data, error } = id
    ? await db()
        .from("email_campaigns")
        .update({ ...saved, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("user_id", auth.user.id)
        .eq("status", "Draft")
        .select("*")
        .single()
    : await db().from("email_campaigns").insert(saved).select("*").single();
  if (error) return NextResponse.json({ error: "Couldn't save the campaign." }, { status: 500 });
  return NextResponse.json({ campaign: data });
}
