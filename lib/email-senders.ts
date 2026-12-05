// ── Sending addresses ─────────────────────────────────────────────────────
// An account can have several verified sending domains (email_senders, one
// row per domain). A campaign sends from the one it picked (sender_id);
// anything without a pick (older campaigns, inbox replies) uses the
// account's default.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any;

/** The sender a campaign or reply should use: the one picked if it still exists, else the default. */
export async function senderFor(database: Db, userId: string, senderId?: string | null): Promise<any | null> {
  if (senderId) {
    const { data } = await database.from("email_senders").select("*").eq("user_id", userId).eq("id", senderId).maybeSingle();
    if (data) return data;
  }
  const { data } = await database
    .from("email_senders")
    .select("*")
    .eq("user_id", userId)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1);
  return data?.[0] || null;
}

/** All of an account's sending addresses, the default first. */
export async function sendersOf(database: Db, userId: string): Promise<any[]> {
  const { data } = await database
    .from("email_senders")
    .select("*")
    .eq("user_id", userId)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true });
  return data || [];
}
