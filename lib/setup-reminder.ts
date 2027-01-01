import { nextSetupStep, setupUnfinished, type SetupProfile } from "./setup-flow";
import { planIncludes } from "./entitlements";

export const HOUR = 3600000;
export type Candidate = SetupProfile & {
  paused?: boolean | null;
  stripe_subscription_id?: string | null;
  stripe_customer_id?: string | null;
};

export function reminderStep(p: Candidate, paidAt: number, now: number) {
  if (!p.stripe_subscription_id || !p.stripe_customer_id || p.subscription_status !== "active" ||
      p.paused || p.role !== "user" || !planIncludes(p, "texting") || !setupUnfinished(p)) return null;
  if (!Number.isFinite(paidAt) || now - paidAt > 7 * 24 * HOUR) return null;
  const reg = (p.a2p_registration || {}) as {
    setupDraft?: { savedAt?: string }; updatedAt?: string; awaiting?: string;
    brandRegistrationSid?: string; campaignSid?: string; status?: string;
  };
  if (reg.brandRegistrationSid || reg.campaignSid) return null;
  const last = Math.max(paidAt, ...[reg.setupDraft?.savedAt, reg.updatedAt].filter(Boolean).map(v => Date.parse(v!)));
  if (!Number.isFinite(last) || now - last < HOUR) return null;
  const step = nextSetupStep(p);
  if (p.messaging_status === "AWAITING_PAYMENT" && reg.awaiting === "domain" && step === "funds") return "funds";
  if (p.messaging_status !== "NOT_STARTED" || (reg.status && reg.status !== "not_started")) return null;
  return step === "website" ? "website" : "details";
}
