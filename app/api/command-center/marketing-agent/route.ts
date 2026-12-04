import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { authenticate, requireAdmin } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Marketing Agent panel. The owner's scheduled AI Marketing Agent writes runs
// through the marketing_agent_ingest RPC (its own key); this route is the
// owner-only read side plus the message box the agent reads on its next run.

function database() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

async function authorize(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) return auth.response;
  return requireAdmin(auth.user);
}

export async function GET(req: NextRequest) {
  const denied = await authorize(req);
  if (denied) return denied;
  const db = database();
  const runKey = req.nextUrl.searchParams.get("run");
  const [runs, messages, selected] = await Promise.all([
    db.from("marketing_agent_runs")
      .select("run_key,run_at,run_type,headline")
      .order("run_at", { ascending: false }).limit(30),
    db.from("marketing_agent_messages")
      .select("id,created_at,body,status,reply,replied_at,answered_in_run")
      .order("created_at", { ascending: false }).limit(40),
    (runKey && /^\d{4}-\d{2}-\d{2}-(morning|evening|manual)$/.test(runKey)
      ? db.from("marketing_agent_runs").select("run_key,run_at,run_type,headline,data,report_md").eq("run_key", runKey)
      : db.from("marketing_agent_runs").select("run_key,run_at,run_type,headline,data,report_md").order("run_at", { ascending: false })
    ).limit(1).maybeSingle(),
  ]);
  if (runs.error || messages.error || selected.error) {
    console.error("[marketing-agent] Read failed", runs.error?.code || messages.error?.code || selected.error?.code);
    return NextResponse.json({ error: "The Marketing Agent panel is temporarily unavailable." }, { status: 503 });
  }
  return NextResponse.json(
    { runs: runs.data, run: selected.data, messages: messages.data },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const denied = await authorize(req);
  if (denied) return denied;
  let body: { message?: unknown };
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 4000) {
    return NextResponse.json({ error: "Write a message of up to 4,000 characters." }, { status: 400 });
  }
  const { data, error } = await database()
    .from("marketing_agent_messages").insert({ body: message })
    .select("id,created_at,body,status,reply,replied_at,answered_in_run").single();
  if (error) {
    console.error("[marketing-agent] Message save failed", error.code);
    return NextResponse.json({ error: "Couldn't save your message. Try again." }, { status: 503 });
  }
  return NextResponse.json({ message: data });
}
