import { NextRequest, NextResponse } from "next/server";
import { authenticate } from "@/lib/auth-guard";
import { createServiceClient } from "@/lib/messaging-driver";
import { cleanSetupDraft } from "@/lib/setup-flow";

// ── Save guided setup progress ─────────────────────────────────────────────
//
// Saves what the customer has filled in so far, so leaving halfway loses
// nothing. This is only a draft: it buys nothing and submits nothing.
// /api/register-10dlc is still the one place that validates the details and
// starts activation, and it clears the draft.

export async function POST(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const draft = cleanSetupDraft(body.draft);
  const db = createServiceClient();

  const { data: profile } = await db
    .from("profiles")
    .select("messaging_status, a2p_registration")
    .eq("id", auth.user.id)
    .single();
  if (!profile) return NextResponse.json({ success: false, error: "Profile not found" }, { status: 404 });
  // Once submitted, the activation driver owns this record.
  if (profile.messaging_status && profile.messaging_status !== "NOT_STARTED") {
    return NextResponse.json({ success: true, saved: false });
  }

  const registration = (profile.a2p_registration || {}) as Record<string, unknown>;
  const { data: saved, error } = await db
    .from("profiles")
    .update({
      ...(draft.industry ? { industry: draft.industry } : {}),
      a2p_registration: {
        ...registration,
        status: registration.status || "not_started",
        setupDraft: { ...draft, savedAt: new Date().toISOString() },
      },
    })
    .eq("id", auth.user.id)
    // A submission that lands while this is saving wins.
    .or("messaging_status.is.null,messaging_status.eq.NOT_STARTED")
    .select("id");
  if (error) {
    console.error("[onboarding/setup] save failed:", error.message);
    return NextResponse.json({ success: false, error: "We couldn't save that. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ success: true, saved: !!saved?.length });
}
