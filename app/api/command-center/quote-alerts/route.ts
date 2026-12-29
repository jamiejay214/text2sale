import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sendAdminAlertSMS } from "@/lib/admin-alert";
import { runQuoteAlerts } from "@/lib/quote-alerts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Command Center alerts and owner texts for myaffordablehealthquotes.org
// (visits, form starts, leads). Runs every minute via Vercel cron.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = process.env.TRUSTEDQUOTES_SUPABASE_URL;
  const key = process.env.TRUSTEDQUOTES_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ configured: false });

  const auth = { persistSession: false, autoRefreshToken: false };
  const result = await runQuoteAlerts(
    createClient(url, key, { auth }),
    createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth }),
    sendAdminAlertSMS,
  );
  return NextResponse.json(result, { status: result.failed.length ? 503 : 200 });
}
