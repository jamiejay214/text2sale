// ── Guided setup ───────────────────────────────────────────────────────────
//
// What a new customer still has to do before they can start, one short screen
// at a time. The dashboard opens it after checkout and again on later visits
// until it's done (components/workspace/SetupWizard.tsx).
//
// Nothing here stores "which screen were they on": the next screen is worked
// out from what has been saved, so it can't disagree with the account.

import { planIncludes, type PlanProfile } from "./entitlements";
import { isIndustryId, registrationVertical } from "./industries";
import { USAGE_RATES } from "./plans";

export type BusinessFormValues = {
  businessName: string;
  /** Empty until the customer picks one, so nobody is registered as an LLC by default. */
  businessType: "" | "llc" | "corporation" | "partnership" | "non_profit" | "sole_proprietor";
  ein: string;
  businessAddress: string;
  businessCity: string;
  businessState: string;
  businessZip: string;
  contactPhone: string;
  contactEmail: string;
  industry: string;
  businessDescription: string;
  /** A domain we register for them (charged from their balance). */
  domainRequest: { domain: string; price: number } | null;
  /** A domain Text2Sale already registered for them, kept on re-submit. */
  existingDomain: string;
  areaCode: string;
};

export const EMPTY_BUSINESS_FORM: BusinessFormValues = {
  businessName: "",
  businessType: "",
  ein: "",
  businessAddress: "",
  businessCity: "",
  businessState: "",
  businessZip: "",
  contactPhone: "",
  contactEmail: "",
  industry: "",
  businessDescription: "",
  domainRequest: null,
  existingDomain: "",
  areaCode: "",
};

export type SetupDraft = Partial<BusinessFormValues> & { savedAt?: string };

export const DETAIL_STEPS = ["industry", "business", "contact", "website"] as const;
export type DetailStep = (typeof DETAIL_STEPS)[number];
export type SetupStep = DetailStep | "funds" | "done";

const BUSINESS_TYPES = ["llc", "corporation", "partnership", "non_profit", "sole_proprietor"];
const digitsOnly = (v: string) => v.replace(/\D/g, "");

/** What is missing on one screen, or null when it's complete. */
export function detailStepProblem(step: DetailStep, v: BusinessFormValues): string | null {
  switch (step) {
    case "industry":
      if (!registrationVertical(v.industry)) return "Choose your industry.";
      if (["GAMBLING", "POLITICAL", "GOVERNMENT"].includes(v.industry)) {
        return "This industry needs a quick review first. Email support@text2sale.com and we'll set it up with you.";
      }
      return null;
    case "business":
      if (v.businessName.trim().length < 2) return "Enter your legal business name.";
      if (!BUSINESS_TYPES.includes(v.businessType)) return "Choose your business type.";
      if (digitsOnly(v.ein).length !== 9) return "Your EIN must be 9 digits.";
      return null;
    case "contact":
      if (v.businessAddress.trim().length < 3) return "Enter your street address.";
      if (v.businessCity.trim().length < 2) return "Enter your city.";
      if (!/^[A-Za-z]{2}$/.test(v.businessState.trim())) return "Enter your 2-letter state.";
      if (!/^\d{5}(-\d{4})?$/.test(v.businessZip.trim())) return "Enter a 5-digit ZIP code.";
      if (digitsOnly(v.contactPhone).replace(/^1(?=\d{10}$)/, "").length !== 10) return "Enter a 10-digit business phone number.";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.contactEmail.trim())) return "Enter a valid business email.";
      return null;
    case "website":
      if (!v.domainRequest && !v.existingDomain) return "Choose an address for your website.";
      return null;
  }
}

/** Why the whole form can't be submitted yet, or null when it can. */
export function businessFormProblem(v: BusinessFormValues): string | null {
  for (const step of DETAIL_STEPS) {
    const problem = detailStepProblem(step, v);
    if (problem) return problem;
  }
  return null;
}

const TEXT_LIMITS = {
  businessName: 100, ein: 10, businessAddress: 100, businessCity: 100, businessState: 2, businessZip: 10,
  contactPhone: 20, contactEmail: 150, businessDescription: 500, areaCode: 3,
} as const;

/** Keeps only known fields, at a sane length. Half-finished answers are fine. */
export function cleanSetupDraft(input: unknown): SetupDraft {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const draft: SetupDraft = {};
  for (const [key, max] of Object.entries(TEXT_LIMITS) as [keyof typeof TEXT_LIMITS, number][]) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) draft[key] = value.trim().slice(0, max);
  }
  if (BUSINESS_TYPES.includes(String(raw.businessType))) draft.businessType = raw.businessType as BusinessFormValues["businessType"];
  if (isIndustryId(raw.industry)) draft.industry = raw.industry;
  const domain = raw.domainRequest as { domain?: unknown; price?: unknown } | null | undefined;
  const price = Number(domain?.price);
  if (typeof domain?.domain === "string" && domain.domain.length <= 120 && Number.isFinite(price) && price > 0 && price <= 500) {
    draft.domainRequest = { domain: domain.domain, price };
  }
  return draft;
}

export type SetupProfile = PlanProfile & {
  role?: string | null;
  manager_id?: string | null;
  phone?: string | null;
  industry?: string | null;
  business_description?: string | null;
  messaging_status?: string | null;
  wallet_balance?: number | string | null;
  owned_numbers?: unknown[] | null;
  custom_domain?: string | null;
  a2p_registration?: unknown;
};

type SavedRegistration = Partial<BusinessFormValues> & {
  desiredAreaCode?: string | null;
  setupDraft?: SetupDraft | null;
  domainPurchase?: { domain?: string; state?: string } | null;
};
const savedRegistration = (profile: SetupProfile) => (profile.a2p_registration || {}) as SavedRegistration;

/** The form as it stands: submitted details, then the saved draft, then the account. */
export function initialBusinessForm(profile: SetupProfile): BusinessFormValues {
  const reg = savedRegistration(profile);
  const draft = reg.setupDraft || {};
  const bought = !!profile.custom_domain && reg.domainPurchase?.domain === profile.custom_domain && reg.domainPurchase?.state === "bought";
  return {
    businessName: draft.businessName || reg.businessName || "",
    businessType: draft.businessType || reg.businessType || "",
    ein: draft.ein || reg.ein || "",
    businessAddress: draft.businessAddress || reg.businessAddress || "",
    businessCity: draft.businessCity || reg.businessCity || "",
    businessState: draft.businessState || reg.businessState || "",
    businessZip: draft.businessZip || reg.businessZip || "",
    contactPhone: draft.contactPhone || reg.contactPhone || profile.phone || "",
    contactEmail: draft.contactEmail || reg.contactEmail || profile.email || "",
    industry: draft.industry || reg.industry || profile.industry || "",
    businessDescription: draft.businessDescription || profile.business_description || "",
    domainRequest: bought ? null : draft.domainRequest || null,
    existingDomain: bought ? String(profile.custom_domain) : "",
    areaCode: draft.areaCode || reg.desiredAreaCode || "",
  };
}

/** Business details haven't been sent yet. */
export function detailsPending(profile: SetupProfile): boolean {
  return planIncludes(profile, "texting") && (!profile.messaging_status || profile.messaging_status === "NOT_STARTED");
}

/** What setup will spend from the wallet: the website's first year and a month of the phone number. */
export function setupCost(profile: SetupProfile): { website: number; number: number; total: number } {
  const website = planIncludes(profile, "texting") && !profile.custom_domain
    ? Number(savedRegistration(profile).domainRequest?.price) || 0
    : 0;
  const number = (profile.owned_numbers?.length || 0) > 0 ? 0 : USAGE_RATES.localNumberMonthly;
  return { website, number, total: Math.round((website + number) * 100) / 100 };
}

/** Setup would stall because the wallet can't cover what it has to buy. */
export function fundsNeeded(profile: SetupProfile): boolean {
  const wallet = Number(profile.wallet_balance) || 0;
  const cost = setupCost(profile);
  // Texting stalls on the website, which is bought before the number.
  if (planIncludes(profile, "texting")) return cost.website > 0 && wallet < cost.total;
  return wallet <= 0 && cost.number > 0;
}

export function setupSteps(profile: SetupProfile): SetupStep[] {
  return planIncludes(profile, "texting") ? [...DETAIL_STEPS, "funds", "done"] : ["industry", "funds", "done"];
}

/** Where to pick up: the first screen that isn't finished. */
export function nextSetupStep(profile: SetupProfile, form: BusinessFormValues = initialBusinessForm(profile)): SetupStep {
  if (detailsPending(profile)) {
    // With every answer saved, the website screen is where they send it.
    return DETAIL_STEPS.find((step) => detailStepProblem(step, form)) || "website";
  }
  if (!planIncludes(profile, "texting") && detailStepProblem("industry", form)) return "industry";
  return fundsNeeded(profile) ? "funds" : "done";
}

/**
 * Open the setup by itself for a customer who signed up on their own and still
 * has something to finish. Managers, comped accounts and team members set up
 * under someone else, so they are left alone.
 */
export function setupUnfinished(profile: SetupProfile): boolean {
  if (profile.free_subscription || profile.manager_id || (profile.role && profile.role !== "user")) return false;
  return detailsPending(profile) || fundsNeeded(profile);
}
