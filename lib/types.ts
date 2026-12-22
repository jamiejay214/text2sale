// ============================================================
// Shared types for Text2Sale
// These match the Supabase DB schema (snake_case)
// ============================================================

export type Profile = {
  id: string;
  role: "user" | "admin" | "manager";
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  referral_code: string;
  credits: number;
  verified: boolean;
  paused: boolean;
  workflow_note: string;
  wallet_balance: number;
  usage_history: UsageHistoryItem[];
  owned_numbers: OwnedNumber[];
  plan: Plan;
  subscription_status: "active" | "trialing" | "canceling" | "past_due" | "inactive";
  // Admin-granted comp — when true, user is treated as subscribed even without
  // an active Stripe subscription, and Stripe webhooks won't override the flag.
  free_subscription: boolean;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  opt_out_settings: OptOutSettings;
  team_code: string;
  manager_id: string | null;
  referred_by: string | null;
  referral_rewarded: boolean;
  total_deposited: number;
  a2p_registration: A2PRegistration | null;
  compliance_log: ComplianceEventRecord[] | null;
  auto_recharge: { enabled: boolean; threshold: number; amount: number } | null;
  // Profile-level quiet hours. Enabled by default for TCPA compliance.
  // Stored on the row directly (not as JSON) so SQL can check them cheaply.
  quiet_hours_enabled?: boolean;
  quiet_hours_start_hour?: number; // 0-23, default 21 (9 PM)
  quiet_hours_end_hour?: number;   // 0-23, default 8 (8 AM)
  visitor_alerts?: boolean;
  business_slug?: string | null;
  business_description?: string | null;
  business_logo_url?: string | null;
  tag_library?: TagLibraryEntry[] | null;
  ai_instructions?: string | null;
  ai_auto_reply?: boolean;
  ai_plan?: boolean;
  free_ai_plan?: boolean;
  agent_plan?: boolean;
  // USHA partner flag. When `is_usha` is true we hide AI features and pin the
  // user to the Standard plan. `usha_prompted` tracks whether we have already
  // asked — so the popup only shows once per user.
  is_usha?: boolean;
  usha_prompted?: boolean;
  industry?: string;
  // Texting activation (see lib/messaging-status.ts). These columns exist from
  // migration 010; the admin pipeline reads them to show how far along each
  // customer is.
  messaging_status?: string;
  messaging_status_at?: string;
  messaging_error?: string | null;
  messaging_attempts?: number;
  messaging_next_attempt_at?: string | null;
  custom_domain?: string | null;
  available_hours?: Record<string, unknown> | null;
  appointment_reminders?: Record<string, unknown> | null;
  google_calendar_tokens?: Record<string, unknown> | null;
  created_at: string;
};

export type TagLibraryEntry = {
  name: string;
  // Tailwind color key — one of "violet" | "emerald" | "amber" | "red" |
  // "blue" | "pink" | "cyan" | "indigo" | "orange" | "lime" | "fuchsia" |
  // "zinc". Stored as a string so we can extend without a migration.
  color: string;
};

export type ComplianceEventRecord = {
  id: string;
  type: "opt_out" | "opt_in" | "dnc_added" | "dnc_removed" | "consent_recorded";
  contactPhone: string;
  contactName: string;
  method: "sms_keyword" | "manual" | "csv_import" | "api";
  keyword?: string;
  fromNumber?: string;
  timestamp: string;
  userId: string;
};

export type A2PRegistration = {
  status: "not_started" | "brand_pending" | "brand_approved" | "brand_failed"
    | "campaign_pending" | "campaign_approved" | "campaign_failed" | "completed";
  // Trust Hub / Brand
  customerProfileSid: string | null;
  trustProductSid: string | null;
  brandRegistrationSid: string | null;
  brandStatus: string | null;
  // Messaging Service & Campaign
  messagingServiceSid: string | null;
  campaignSid: string | null;
  campaignStatus: string | null;
  // Business info (stored for reference)
  businessName: string;
  businessType: "sole_proprietor" | "partnership" | "corporation" | "llc" | "non_profit";
  ein: string;
  businessAddress: string;
  businessCity: string;
  businessState: string;
  businessZip: string;
  businessCountry: string;
  website: string;
  // Authorized contact
  contactFirstName: string;
  contactLastName: string;
  contactEmail: string;
  contactPhone: string;
  // Campaign info
  useCase: string;
  description: string;
  sampleMessages: string[];
  messageFlow: string;
  optInMessage: string;
  optOutMessage: string;
  helpMessage: string;
  hasEmbeddedLinks: boolean;
  hasEmbeddedPhone: boolean;
  // EIN certificate (uploaded proof of EIN)
  einCertificatePath?: string | null;
  einCertificateName?: string | null;
  einCertificateType?: string | null;
  einCertificateUploadedAt?: string | null;
  // Errors
  errors: string[];
  updatedAt: string;
  // ── Activation pipeline (written by the server; see lib/messaging-driver.ts)
  industry?: string;
  /** "hosted": we build and host the site on their domain. "own": they gave us a site. */
  websiteMode?: "hosted" | "own";
  /** The domain the customer chose and agreed to pay for, before it is bought. */
  domainRequest?: { domain: string; price: number; requestedAt: string } | null;
  /** Set while the account is parked waiting for the customer to add funds. */
  awaiting?: "domain" | "brand" | "campaign" | "number" | null;
  /** Something only the operator can fix (Telnyx balance, credentials, a stalled site). */
  adminAlert?: { code: string; message: string; at: string; notifiedAt?: string } | null;
  desiredAreaCode?: string | null;
  /** Guided setup answers saved before the details are submitted. */
  setupDraft?: import("./setup-flow").SetupDraft | null;
  /** Set once the customer's website has answered a live check. */
  siteLiveAt?: string | null;
  brandIdentityStatus?: string | null;
  campaignAttempt?: number;
  /** How many brands have been submitted for this account (each costs a fee). */
  brandSubmissions?: number;
  /** Highest brand submission attempt whose carrier fee has been debited. */
  brandFeePaidThrough?: number;
  /** Highest campaign submission attempt whose carrier review fee has been debited. */
  campaignFeePaidThrough?: number;
  /** Customer-editable presentation for the public business website. */
  siteConfig?: import("./site-config").BusinessSiteConfig | null;
  /** Bumped when the homepage, opt-in, privacy, and terms pages pass live checks. */
  siteVerifiedVersion?: number;
};

export type OptOutSettings = {
  keywords: string[];
  optInKeywords: string[];
  autoReplyMessage: string;
  optInReplyMessage: string;
  includeCompanyName: boolean;
  companyName: string;
  confirmOptOut: boolean;
  autoMarkDnc: boolean;
  firstMessageText?: string;
};

export type Plan = {
  name: string;
  price: number;
  messageCost: number;
  /** text | dialer | complete (lib/plans.ts). Missing on legacy rows: Text. */
  key?: "text" | "dialer" | "complete";
  /** A downgrade booked for the next renewal, and when it takes effect. */
  pendingKey?: "text" | "dialer" | "complete" | null;
  pendingAt?: string | null;
  /** End of the free trial (ISO), while the subscription is trialing. */
  trialEndsAt?: string | null;
  /** Bought with the 14-day money-back guarantee (lib/trial.ts). */
  guarantee?: boolean;
  /** The trial is set to end without a charge. */
  trialCancels?: boolean;
  /** A paid plan set to end (ISO): the last day of access, when it is canceling. */
  endsAt?: string | null;
};

export type UsageHistoryItem = {
  id: string;
  type: "charge" | "credit_add" | "credit_remove" | "fund_add" | "number_purchase";
  amount: number;
  description: string;
  createdAt: string;
  status?: "succeeded" | "failed";
};

export type OwnedNumber = {
  id: string;
  number: string;
  alias: string;
  /** Call forwarding: ring this cell for calls the AI receptionist isn't taking. */
  forwardEnabled?: boolean;
  forwardTo?: string | null;
  /** The AI receptionist never answers this number: its calls go straight to forwarding or the browser. */
  aiOff?: boolean;
};

export type Contact = {
  pipeline_stage?: string;
  campaign_id?: string | null;
  consent_source?: string;
  consent_at?: string | null;
  follow_up_at?: string | null;
  deal_value?: number;
  id: string;
  user_id: string;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  city: string;
  state: string;
  tags: string[];
  notes: string;
  dnc: boolean;
  campaign: string;
  address: string;
  zip: string;
  lead_source: string;
  quote: string;
  policy_id: string;
  timeline: string;
  household_size: string;
  date_of_birth: string;
  age: string;
  created_at: string;
};

export type CampaignStep = {
  id: string;
  message: string;
  delayMinutes: number; // delay before sending this step (0 for first)
};

export type Campaign = {
  omit_first_opt_out?: boolean;
  id: string;
  user_id: string;
  name: string;
  audience: number;
  sent: number;
  replies: number;
  failed: number;
  status: "Draft" | "Sending" | "Completed" | "Paused" | "Scheduled";
  message: string;
  steps: CampaignStep[];
  selected_numbers: string[];
  logs: CampaignLog[];
  // Per-campaign quiet hours override. null/undefined = inherit from the user's
  // profile-level quiet hours setting. Set these to tailor the send window for
  // a specific campaign (e.g. a 10am–6pm call-center blast).
  quiet_hours_enabled?: boolean | null;
  quiet_hours_start_hour?: number | null;
  quiet_hours_end_hour?: number | null;
  created_at: string;
};

export type CampaignLog = {
  id: string;
  createdAt: string;
  attempted: number;
  success: number;
  failed: number;
  notes: string;
};

export type Conversation = {
  archived?: boolean;
  id: string;
  user_id: string;
  contact_id: string;
  preview: string;
  unread: number;
  last_message_at: string;
  starred: boolean;
  created_at: string;
  from_number?: string;
  ai_enabled?: boolean;
  agent_enabled?: boolean;
  ai_skipped_reason?: string | null;
  // Last real reply from the lead (opt-outs excluded) and last AI reply.
  replied_at?: string | null;
  ai_replied_at?: string | null;
};

export type Message = {
  picture_path?: string | null;
  id: string;
  conversation_id: string;
  direction: "inbound" | "outbound";
  body: string;
  status: "sent" | "delivered" | "failed" | "received";
  created_at: string;
  from_number?: string;
  /** Telnyx message id, so delivery receipts update this exact message. */
  telnyx_message_id?: string | null;
  /** "email" for email replies in the thread; texts are "sms". */
  channel?: "sms" | "email";
  email_subject?: string | null;
};

// Conversation with messages and contact joined in
export type ConversationWithDetails = Conversation & {
  messages: Message[];
  contact: Contact | null;
};

export type MessageTemplate = {
  id: string;
  user_id: string;
  name: string;
  body: string;
  category: string;
  created_at: string;
};

export type ScheduledMessage = {
  id: string;
  user_id: string;
  contact_id: string;
  body: string;
  from_number: string;
  scheduled_at: string;
  status: "pending" | "sent" | "failed" | "cancelled";
  created_at: string;
  // Set by workflow enrollment paths. When present, this message is part of
  // a multi-step drip and should cancel automatically if the lead replies.
  campaign_id?: string | null;
  cancel_on_reply?: boolean | null;
  last_error?: string | null;
  provider_message_id?: string | null;
  campaign_run_id?: string | null;
};

export type QuickReply = {
  id: string;
  label: string;
  body: string;
};

export const DEFAULT_PLAN: Plan = {
  name: "Text2Sale Package",
  price: 39.99,
  messageCost: 0.012,
};
