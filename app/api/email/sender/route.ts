import { NextRequest, NextResponse } from "next/server";
import { authenticateWorkspace } from "@/lib/workspace-auth";
import { db, emailAccount } from "@/lib/email-campaigns";
import { senderFor, sendersOf } from "@/lib/email-senders";
import { createEmailDomain, deleteEmailDomain, emailConfigured, verifyEmailDomain, type DnsRecord } from "@/lib/telnyx-email";
import { inspectDns } from "@/lib/email-dns";
import { addDnsRecord, listDnsRecords } from "@/lib/vercel-domains";

// The customer's sending domain, registered with Telnyx Email. On a domain
// Text2Sale registered for them (profiles.custom_domain), or a subdomain of
// it, we publish the DNS records ourselves; on any other domain we look up
// what it already has and show each record as a step (lib/email-dns.ts).

const DOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.[a-z]{2,}$/;

/** Publish records on a Vercel-managed zone. Skips SPF where one exists: two SPF records break both. */
async function publishRecords(zone: string, records: DnsRecord[]) {
  const existing = await listDnsRecords(zone);
  const host = (name: string) => (name === zone ? "" : name.endsWith(`.${zone}`) ? name.slice(0, -(zone.length + 1)) : name);
  for (const record of records) {
    const spfTaken = record.value.startsWith("v=spf1") && existing.some((r) => r.type === "TXT" && (r.name === "@" ? "" : r.name) === host(record.name) && r.value.startsWith("v=spf1"));
    if (spfTaken) continue;
    await addDnsRecord(zone, record);
  }
}

/** The Text2Sale-managed zone a sending domain belongs to, if any. */
const managedZone = (domain: string, customDomain: string | null) =>
  customDomain && (domain === customDomain || domain.endsWith(`.${customDomain}`)) ? customDomain : null;

/** The step-by-step DNS guide, only while the domain still needs records. */
const guideFor = (sender: { domain: string; status: string; dns_records: DnsRecord[] } | null) =>
  sender && sender.status !== "verified" ? inspectDns(sender.domain, sender.dns_records || []) : Promise.resolve(null);

export async function GET(req: NextRequest) {
  const auth = await authenticateWorkspace(req);
  if (!auth.ok) return auth.response;
  const database = db();
  const account = await emailAccount(database, auth.user.id);
  const senders = await sendersOf(database, auth.user.id);
  const plans = await Promise.all(senders.map((s) => guideFor(s)));
  const dnsPlans: Record<string, unknown> = {};
  senders.forEach((s, i) => { dnsPlans[s.id] = plans[i]; });
  return NextResponse.json({
    enabled: emailConfigured(),
    account: { ok: account.ok, error: account.error || null, businessName: account.businessName, address: account.address, replyTo: account.replyTo, logoUrl: account.logoUrl, industry: account.industry },
    suggestedDomain: account.customDomain,
    // The default sender, for screens that only show one.
    sender: senders[0] || null,
    dnsPlan: senders[0] ? dnsPlans[senders[0].id] : null,
    senders,
    dnsPlans,
  });
}

/** The account's sending addresses and DNS guides, as GET returns them. */
async function listing(database: ReturnType<typeof db>, userId: string, picked?: { id: string } | null) {
  const senders = await sendersOf(database, userId);
  const plans = await Promise.all(senders.map((s) => guideFor(s)));
  const dnsPlans: Record<string, unknown> = {};
  senders.forEach((s, i) => { dnsPlans[s.id] = plans[i]; });
  const sender = picked ? senders.find((s) => s.id === picked.id) || null : senders[0] || null;
  return { sender, dnsPlan: sender ? dnsPlans[sender.id] : null, senders, dnsPlans };
}

export async function POST(req: NextRequest) {
  const auth = await authenticateWorkspace(req);
  if (!auth.ok) return auth.response;
  if (!emailConfigured()) return NextResponse.json({ error: "Email sending isn't switched on yet." }, { status: 503 });
  const userId = auth.user.id;
  const body = await req.json().catch(() => ({}));
  const database = db();
  const account = await emailAccount(database, userId);
  if (!account.ok) return NextResponse.json({ error: account.error }, { status: 412 });
  const senderId = typeof body.senderId === "string" && body.senderId ? body.senderId : null;

  try {
    if (body.action === "refresh") {
      const sender = await senderFor(database, userId, senderId);
      if (!sender?.provider_domain_id) return NextResponse.json({ error: "Set up a sending domain first." }, { status: 404 });
      const status = await verifyEmailDomain(sender.provider_domain_id);
      await database
        .from("email_senders")
        .update({
          status: status.verified ? "verified" : "pending",
          verified_at: status.verified ? sender.verified_at || new Date().toISOString() : null,
          dns_records: status.records,
          updated_at: new Date().toISOString(),
        })
        .eq("id", sender.id)
        .eq("user_id", userId);
      return NextResponse.json(await listing(database, userId, sender));
    }

    if (body.action === "default") {
      const { data: target } = await database.from("email_senders").select("id").eq("id", senderId).eq("user_id", userId).maybeSingle();
      if (!target) return NextResponse.json({ error: "That sending address wasn't found." }, { status: 404 });
      await database.from("email_senders").update({ is_default: false }).eq("user_id", userId).eq("is_default", true);
      await database.from("email_senders").update({ is_default: true }).eq("id", target.id).eq("user_id", userId);
      return NextResponse.json(await listing(database, userId, target));
    }

    if (body.action === "remove") {
      const { data: target } = await database.from("email_senders").select("id, is_default, provider_domain_id").eq("id", senderId).eq("user_id", userId).maybeSingle();
      if (!target) return NextResponse.json({ error: "That sending address wasn't found." }, { status: 404 });
      if (target.is_default) return NextResponse.json({ error: "Make another address the default before removing this one." }, { status: 409 });
      const { count: busy } = await database.from("email_campaigns").select("id", { count: "exact", head: true }).eq("sender_id", target.id).in("status", ["Scheduled", "Sending", "Paused"]);
      if (busy) return NextResponse.json({ error: "A scheduled or sending campaign uses this address. Finish or cancel it first." }, { status: 409 });
      await database.from("email_senders").delete().eq("id", target.id).eq("user_id", userId);
      if (target.provider_domain_id) await deleteEmailDomain(target.provider_domain_id).catch((e) => console.warn("[email/sender] domain not removed", e));
      return NextResponse.json(await listing(database, userId));
    }

    const domain = String(body.domain || account.customDomain || "").trim().toLowerCase().replace(/^www\./, "");
    if (!DOMAIN_RE.test(domain)) return NextResponse.json({ error: "Enter a domain like yourbusiness.com." }, { status: 400 });
    const fromLocal = String(body.fromLocal || "hello").trim().toLowerCase();
    if (!/^[a-z0-9._-]{1,64}$/.test(fromLocal)) return NextResponse.json({ error: "The address before @ can use letters, numbers, dots and dashes." }, { status: 400 });
    const fromName = String(body.fromName || account.businessName).trim().slice(0, 120);
    const replyTo = String(body.replyTo || account.replyTo || "").trim().slice(0, 254) || null;

    const { data: taken } = await database.from("email_senders").select("user_id").eq("domain", domain).neq("user_id", userId).limit(1);
    if (taken?.length) return NextResponse.json({ error: "That domain is already used by another account." }, { status: 409 });

    // Which row this is: the one named, the one already on this domain, a new
    // one ("Add another address"), or else the default (changing its domain).
    const senders = await sendersOf(database, userId);
    const sameDomain = senders.find((s) => s.domain === domain) || null;
    const named = senderId ? senders.find((s) => s.id === senderId) || null : null;
    if (senderId && !named) return NextResponse.json({ error: "That sending address wasn't found." }, { status: 404 });
    if (named && sameDomain && sameDomain.id !== named.id) return NextResponse.json({ error: "You already have a sending address on that domain." }, { status: 409 });
    const current = named || sameDomain || (body.action === "add" ? null : senders[0] || null);

    let providerId: string = current?.domain === domain ? current.provider_domain_id : "";
    let records: DnsRecord[] = current?.domain === domain ? current.dns_records : [];
    let verified = current?.domain === domain && current.status === "verified";
    let dnsManaged = current?.domain === domain ? Boolean(current.dns_managed) : false;
    if (!providerId) {
      const created = await createEmailDomain(domain);
      providerId = created.id;
      records = created.records;
      verified = created.verified;
      // Switching this address to another domain: drop the old one from Telnyx (best effort).
      if (current?.provider_domain_id && current.domain !== domain) {
        await deleteEmailDomain(current.provider_domain_id).catch((e) => console.warn("[email/sender] old domain not removed", e));
      }
      const zone = managedZone(domain, account.customDomain);
      if (zone) {
        try {
          await publishRecords(zone, records);
          dnsManaged = true;
        } catch {
          dnsManaged = false; // fall back to showing the records
        }
      }
    }

    const fields = {
      domain,
      provider_domain_id: providerId,
      from_local: fromLocal,
      from_name: fromName,
      reply_to: replyTo,
      status: verified ? "verified" : "pending",
      verified_at: verified ? (current?.domain === domain && current.verified_at) || new Date().toISOString() : null,
      dns_records: records,
      dns_managed: dnsManaged,
      updated_at: new Date().toISOString(),
    };
    // A new domain needs its own reply inbox and delivery webhook.
    const domainChanged = current && current.domain !== domain;
    const { data, error } = current
      ? await database
          .from("email_senders")
          .update(domainChanged ? { ...fields, inbox_id: null, inbox_address: null, webhook_id: null, events_backfilled_at: null } : fields)
          .eq("id", current.id)
          .eq("user_id", userId)
          .select("id")
          .single()
      : await database
          .from("email_senders")
          .insert({ ...fields, user_id: userId, is_default: senders.length === 0 })
          .select("id")
          .single();
    if (error) throw error;
    return NextResponse.json(await listing(database, userId, data));
  } catch (e) {
    console.error("[email/sender]", e);
    return NextResponse.json({ error: "Couldn't set up the sending domain. Please try again." }, { status: 502 });
  }
}
