import type { SupabaseClient } from "@supabase/supabase-js";
import { isBotHit } from "@/lib/bot-filter";

// Owner alerts for myaffordablehealthquotes.org, whose data lives in the
// TrustedQuotes Supabase project tagged with `site`.
//
//   visit       Command Center + text (several visitors in one run share a text)
//   form start  Command Center + text
//   lead        Command Center; the text is a backup only (see below)
//
// The site itself already calls the notify-sms edge function on form start and
// lead, which records `form_start:<session>` / `lead:<phone>` in sms_throttle.
// We claim the same key before texting, so whichever side is first wins and the
// owner never gets two texts for one event.

const SITE = "myaffordablehealthquotes";
const DOMAIN = "myaffordablehealthquotes.org";
const URL_CC = `/command?biz=${SITE}`;
const MIN = 60 * 1000;
const VISIT_FRESH_MS = 10 * MIN;
const START_FRESH_MS = 30 * MIN;
const LEAD_LOOKBACK_MS = 2 * 24 * 60 * MIN;
// notify-sms also forwards the lead to the CRM and skips both if the key is
// taken, so give it a long head start before stepping in.
const LEAD_BACKUP_MIN_MS = 3 * MIN;
const LEAD_BACKUP_MAX_MS = 60 * MIN;

type Row = Record<string, unknown>;
type SendSms = (body: string) => Promise<void>;

const clean = (v: unknown, n = 80) =>
  typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().slice(0, n) : "";
const place = (r: Row) => [clean(r.city, 40), clean(r.state, 20)].filter(Boolean).join(", ");
const source = (r: Row) => clean(r.ref_detail, 60) || clean(r.ref_source, 40) || "direct";
const ago = (now: number, ms: number) => new Date(now - ms).toISOString();

function fmtPhone(v: unknown) {
  const d = clean(v, 30).replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : clean(v, 30);
}

// True only for the run that created the alert, so overlapping runs never repeat it.
async function claimAlert(db: SupabaseClient, key: string, kind: "visit" | "signup", title: string, body: string) {
  const { data, error } = await db
    .from("command_notifications")
    .upsert(
      { event_key: key, kind, title: title.slice(0, 120), body: body.slice(0, 300), url: URL_CC },
      { onConflict: "event_key", ignoreDuplicates: true },
    )
    .select("id");
  if (error) throw new Error(`claim ${key}: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

// True when nobody has texted the owner about this event yet.
async function claimText(db: SupabaseClient, key: string) {
  const { data, error } = await db
    .from("sms_throttle")
    .upsert({ key, last_sent: new Date().toISOString() }, { onConflict: "key", ignoreDuplicates: true })
    .select("key");
  if (error) throw new Error(`claim text: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

async function visits(site: SupabaseClient, db: SupabaseClient, sms: SendSms, now: number) {
  const { data, error } = await site
    .from("visitors")
    .select("session_id,created_at,page,city,state,device_type,ref_source,ref_detail,user_agent")
    .eq("site", SITE)
    .gte("created_at", ago(now, VISIT_FRESH_MS))
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) throw new Error(`visitors: ${error.message}`);

  // One row per page view: keep the first page of each session.
  const sessions = new Map<string, Row>();
  for (const r of (data || []) as Row[]) {
    const id = clean(r.session_id, 80);
    if (!id || sessions.has(id) || isBotHit(String(r.user_agent || ""), { path: r.page })) continue;
    sessions.set(id, r);
  }
  const lines: string[] = [];
  for (const [id, r] of sessions) {
    const where = place(r) || "Location unknown";
    const page = clean(r.page, 120) || "/";
    if (await claimAlert(db, `mahq-visit-${id}`, "visit", "New My Affordable Health Quotes visit", `${where} · ${source(r)} · ${page}`)) {
      lines.push(`• ${where} on ${clean(r.device_type, 12).toLowerCase() || "device"}, from ${source(r)}, on ${page}`);
    }
  }
  if (lines.length) {
    const head = lines.length === 1 ? `👀 New visitor on ${DOMAIN}` : `👀 ${lines.length} new visitors on ${DOMAIN}`;
    await sms([head, ...lines.slice(0, 5), lines.length > 5 ? `+ ${lines.length - 5} more` : ""].filter(Boolean).join("\n"));
  }
  return lines.length;
}

async function formStarts(site: SupabaseClient, db: SupabaseClient, sms: SendSms, now: number) {
  const { data, error } = await site
    .from("partial_leads")
    .select("session_id,created_at,zip,who,city,state,ref_source,ref_detail,completed,user_agent")
    .eq("site", SITE)
    .gte("created_at", ago(now, START_FRESH_MS))
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) throw new Error(`partial_leads: ${error.message}`);
  let n = 0;
  for (const r of (data || []) as Row[]) {
    const id = clean(r.session_id, 80);
    if (!id || r.completed === true || isBotHit(String(r.user_agent || ""))) continue; // completed: the lead alert covers it
    const where = [place(r), clean(r.zip, 5)].filter(Boolean).join(" ") || "Location unknown";
    const bits = [where, clean(r.who, 40), source(r)].filter(Boolean).join(" · ");
    if (!(await claimAlert(db, `mahq-start-${id}`, "signup", "✍️ My Affordable quote started", bits))) continue;
    n++;
    if (await claimText(db, `form_start:${id}`)) await sms(`✍️ Quote STARTED on ${DOMAIN}\n${bits}\nWatch for the lead.`);
  }
  return n;
}

async function leads(site: SupabaseClient, db: SupabaseClient, sms: SendSms, now: number) {
  const { data, error } = await site
    .from("leads")
    .select("id,created_at,first_name,last_name,phone,email,zip,who,income,ref_source,ref_detail")
    .eq("site", SITE)
    .gte("created_at", ago(now, LEAD_LOOKBACK_MS))
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw new Error(`leads: ${error.message}`);
  let n = 0;
  for (const r of (data || []) as Row[]) {
    const name = [clean(r.first_name, 40), clean(r.last_name, 40)].filter(Boolean).join(" ") || "New lead";
    const bits = [fmtPhone(r.phone), clean(r.email, 80), clean(r.zip, 5), clean(r.who, 40), clean(r.income, 40), source(r)].filter(Boolean);
    if (await claimAlert(db, `mahq-lead-${r.id}`, "signup", `🔥 My Affordable lead: ${name}`, bits.join(" · "))) n++;

    const age = now - new Date(String(r.created_at)).getTime();
    const digits = clean(r.phone, 30).replace(/\D/g, "").slice(-10);
    if (digits && age >= LEAD_BACKUP_MIN_MS && age <= LEAD_BACKUP_MAX_MS && (await claimText(db, `lead:${digits}`))) {
      await sms(`🔥 NEW LEAD on ${DOMAIN}, call now!\n${name}\n${bits.join("\n")}\n(Backup alert: check it reached your CRM.)`);
    }
  }
  return n;
}

/** Runs each check on its own, so one failing table never silences the others. */
export async function runQuoteAlerts(site: SupabaseClient, db: SupabaseClient, sms: SendSms, now = Date.now()) {
  const names = ["leads", "form_starts", "visits"] as const;
  const results = await Promise.allSettled([leads(site, db, sms, now), formStarts(site, db, sms, now), visits(site, db, sms, now)]);
  const out: Record<string, number> = {};
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") out[names[i]] = r.value;
    else {
      failed.push(names[i]);
      console.error(`[quote-alerts] ${names[i]} failed:`, r.reason);
    }
  });
  return { ...out, failed };
}
