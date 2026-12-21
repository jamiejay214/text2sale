import type { BlogPost } from "./blog-posts";

type NewArticle = Omit<BlogPost, "datePublished" | "dateModified" | "readMinutes">;

// Volume 20: federal rules that changed for insurance agents in late 2026.
const FEDERAL_REGISTER_MORATORIUM =
  "https://www.federalregister.gov/documents/2026/09/23/2026-19493/patient-protection-and-affordable-care-act-temporary-moratoria-on-certain-agent-and-broker";
const FEDERAL_REGISTER_OPT_OUT =
  "https://www.federalregister.gov/documents/2026/10/26/2026-21821/enhancing-the-ability-of-consumers-to-control-the-robocalls";

const ARTICLES: NewArticle[] = [
  {
    slug: "fcc-text-opt-out-rule-2026-revoke-words",
    metaTitle: "FCC Text Opt-Out Rule 2026: The 7 Words Agents Must Honor",
    title: "The FCC's new text opt-out rule: what changed on November 25, 2026",
    description:
      "Since Nov 25, 2026, the FCC lets you pick how people opt out of texts, but any of 7 words must still work. What changed, and what insurance agents should do.",
    excerpt: "Stop, quit, end, revoke, opt out, cancel and unsubscribe. What the FCC's new opt-out rule asks of anyone who texts leads.",
    tags: ["Compliance", "TCPA", "Insurance"],
    intro: [
      "A new FCC rule on text opt-outs took effect on November 25, 2026. It replaces the \"revoke all\" rule that had been delayed to January 31, 2027. If you text leads, a reply with any of seven words (stop, quit, end, revoke, opt out, cancel or unsubscribe) must be treated as an opt-out, and you have at most 10 business days to honor it.",
      "This is a plain-English summary, not legal advice. Talk to a TCPA attorney about your own process.",
    ],
    sections: [
      {
        heading: "What changed",
        paragraphs: [
          "Earlier rules said people could revoke consent using any reasonable method, and a separate \"revoke all\" part would have made one opt-out stop every kind of message from a business. That part was delayed more than once. The new rule, published in the Federal Register on October 26, 2026, changes three things.",
        ],
        bullets: [
          "You can choose an exclusive opt-out method. For texts, that can be a reply with the standardized words. You must say so clearly, and one word such as \"Reply STOP to opt out\" is enough as long as you honor all seven.",
          "\"Revoke all\" is narrower. An opt-out from informational messages applies to that category. An opt-out from marketing still covers all your future marketing calls and texts.",
          "The old January 31, 2027 date no longer applies, because the new section replaces it.",
        ],
      },
      {
        heading: "The seven words you must honor",
        paragraphs: [
          "Many texting tools were built around an older carrier list: stop, end, quit, cancel and unsubscribe. The two words most likely to be missing are \"revoke\" and \"opt out\". Test both from a real phone.",
        ],
        bullets: ["Stop", "Quit", "End", "Revoke", "Opt out", "Cancel", "Unsubscribe"],
      },
      {
        heading: "Deadlines inside the rule",
        paragraphs: ["The rule sets two time limits that matter for anyone texting leads."],
        bullets: [
          "Honor the opt-out within a reasonable time, and no later than 10 business days after you receive it.",
          "You may send one text confirming the opt-out. It cannot include marketing. A confirmation sent within five minutes is presumed to be within the person's consent.",
        ],
      },
      {
        heading: "What insurance agents should do this week",
        paragraphs: ["A short test now is easier than handling a complaint later."],
        bullets: [
          "Text your own number from your system, reply \"revoke\", then test again with \"opt out\". Each should stop your campaigns and mark the contact do-not-text.",
          "Keep \"Reply STOP to opt out\" on your first message.",
          "Treat a marketing opt-out as covering all your marketing, across every number and agent on your team.",
          "Keep a record of when consent was given and when it was revoked.",
          "Be careful with older articles that still give January 31, 2027 as the date.",
        ],
      },
      {
        heading: "How Text2Sale handles it",
        paragraphs: [
          "Text2Sale treats all seven FCC words as opt-outs when a lead replies with one, and marks the contact do-not-contact so later campaigns skip them.",
        ],
      },
    ],
    keyTakeaways: [
      "The rule took effect November 25, 2026.",
      "Stop, quit, end, revoke, opt out, cancel and unsubscribe must all work.",
      "You have at most 10 business days to honor an opt-out.",
      "A marketing opt-out still covers all your future marketing calls and texts.",
    ],
    faq: [
      {
        question: "Is the FCC \"revoke all\" rule dead?",
        answer:
          "In its original form, yes. The new section replaces the January 31, 2027 date. A marketing opt-out still stops all your marketing messages. The FCC also asked for more comments on a one-step \"revoke all\" option, so watch for future changes.",
      },
      {
        question: "Do I have to put all seven words in every text?",
        answer: "No. One standardized word, such as STOP, is enough to disclose the method. You must still honor all seven.",
      },
      {
        question: "What if someone writes \"please don't text me\" instead of a keyword?",
        answer:
          "If you chose reply words as your exclusive method and disclosed it, the rule says you do not have to process other methods. Honoring it anyway is the safer choice and avoids complaints.",
      },
      {
        question: "How fast must I stop texting?",
        answer: "Within a reasonable time, and no more than 10 business days. Most software can do it right away.",
      },
    ],
    relatedSlugs: ["sms-opt-out-keywords-stop-help-start", "sms-consent-records", "tcpa-compliance-texting-leads", "honoring-opt-outs-across-channels"],
    relatedPages: [
      { href: "/10dlc-compliant-texting", label: "10DLC-compliant texting" },
      { href: "/sms-crm-for-insurance-agents", label: "SMS CRM for insurance agents" },
    ],
    sources: [{ href: FEDERAL_REGISTER_OPT_OUT, label: "Federal Register 2026-21821 (91 FR 67214), October 26, 2026" }],
  },
  {
    slug: "fcc-one-to-one-consent-rule-insurance-agents",
    metaTitle: "FCC One-to-One Consent Rule: What Agents Need to Know",
    title: "The FCC one-to-one consent rule: what happened, and what still applies when you text leads",
    description:
      "The FCC's one-to-one consent rule never took effect. Here's what the court decided, what still applies to texting leads, and how to keep clean records.",
    excerpt: "The one-seller-per-consent rule was struck down. The older written-consent rule was not. Here is what that means for shared leads.",
    tags: ["Compliance", "TCPA", "Insurance"],
    intro: [
      "The FCC's one-to-one consent rule, which would have made every consent cover only one seller, never took effect. A federal appeals court struck it down on January 24, 2025. The older rule was not part of that case: a marketing text sent with an autodialer, or a prerecorded message, still needs the person's prior express written consent.",
      "This guide explains both in plain English. It is not legal advice. Talk to a TCPA attorney about your own process.",
    ],
    sections: [
      {
        heading: "What the one-to-one rule would have done",
        paragraphs: [
          "In 2023 the FCC adopted new limits on what counts as consent to marketing calls and texts. For insurance agents who buy shared leads, this mattered a lot, because many of those leads come from forms that list several agencies.",
        ],
        bullets: [
          "One seller per consent: a person could agree to hear from only one company at a time.",
          "Logically and topically associated: the calls or texts had to relate to whatever the person was doing when they gave consent.",
        ],
      },
      {
        heading: "What the court decided",
        paragraphs: [
          "The U.S. Court of Appeals for the Eleventh Circuit ruled in Insurance Marketing Coalition Ltd. v. FCC. It held that the FCC had gone beyond what the TCPA allows. It vacated the part of the 2023 order that contained both limits and sent it back to the FCC.",
          "The law firm Goodwin wrote in September 2025 that the FCC then issued a final rule removing the requirement, and that it \"can now be deemed to be formally abandoned\".",
        ],
      },
      {
        heading: "What did not change",
        paragraphs: ["The ruling did not make texting a free-for-all."],
        bullets: [
          "Texts count as calls. The FCC has treated text messages as calls under the TCPA since 2003.",
          "Marketing robocalls and robotexts still need prior express written consent under the FCC's 2012 rule, which the court said was not at issue.",
          "State laws are separate, and some are stricter about hours and autodialers.",
          "Opt-outs, identification, quiet hours and record keeping still matter.",
        ],
      },
      {
        heading: "What this means if you buy shared leads",
        paragraphs: ["Your defense in a complaint is the paper trail: who agreed, to what, and when."],
        bullets: [
          "Ask your lead vendor for the consent record: the form page, the exact wording, the companies named, the time stamp and the IP address.",
          "If your agency is not clearly covered, or the wording is vague, do not text that lead with automation.",
          "Keep the consent record with the lead.",
          "Say who you are and how to stop messages in the first text.",
          "Honor an opt-out across every campaign and every rep.",
        ],
      },
      {
        heading: "How Text2Sale helps",
        paragraphs: [
          "Text2Sale keeps each lead's conversation in one place and marks a contact do-not-contact when they reply with an opt-out word, so later campaigns skip them. You are still responsible for having consent before you text.",
        ],
      },
    ],
    keyTakeaways: [
      "The one-to-one consent rule was struck down on January 24, 2025 and never took effect.",
      "Prior express written consent for marketing robotexts still applies.",
      "Get the consent record for every shared lead you buy.",
      "State texting laws apply on top of the federal rules.",
    ],
    faq: [
      {
        question: "Is the FCC one-to-one consent rule in effect?",
        answer: "No. The Eleventh Circuit vacated it on January 24, 2025, and the law firm Goodwin reports that the FCC later formally removed it.",
      },
      {
        question: "Do I still need written consent to text insurance leads?",
        answer:
          "For marketing texts sent with an autodialer, the FCC's 2012 rule still requires prior express written consent. Ask a TCPA attorney how this applies to your exact tools.",
      },
      {
        question: "Can a lead form list several agencies?",
        answer:
          "The one-seller limit is gone, but the consent must still clearly cover your agency. Check that your agency is named and that the disclosure is easy to see.",
      },
      {
        question: "Does this change state rules like Florida's?",
        answer: "No. State laws are separate. Check the rules for each state you text into.",
      },
    ],
    relatedSlugs: ["tcpa-compliance-texting-leads", "state-mini-tcpa-laws", "sms-consent-records", "fcc-text-opt-out-rule-2026-revoke-words"],
    relatedPages: [
      { href: "/sms-crm-for-insurance-agents", label: "SMS CRM for insurance agents" },
      { href: "/how-to-text-insurance-leads", label: "How to text insurance leads" },
    ],
    sources: [
      { href: "https://media.ca11.uscourts.gov/opinions/pub/files/202410277.pdf", label: "Eleventh Circuit opinion, No. 24-10277 (January 24, 2025)" },
      { href: "https://www.goodwinlaw.com/en/insights/blogs/2025/09/the-fcc-issues-final-rule-formally-eliminating-the-one-to-one-consent-requirement", label: "Goodwin: FCC final rule eliminating one-to-one consent (September 15, 2025)" },
    ],
  },
  {
    slug: "cms-agent-broker-registration-moratorium-2027",
    metaTitle: "CMS Agent Registration Freeze for 2027: What Agents Need",
    title: "The 2027 CMS agent and broker registration freeze: who it affects and what to do now",
    description:
      "New ACA agents can't register on HealthCare.gov for 2027 until Feb 1. Who is affected, what still works, and how to keep your open enrollment moving.",
    excerpt: "Agents without a 2026 Exchange agreement can't finish 2027 federal Marketplace registration until February 1. Here is what it means.",
    tags: ["Compliance", "Open enrollment", "Insurance"],
    intro: [
      "Since September 22, 2026, CMS has paused new agent and broker registrations on the federal Marketplace for plan year 2027. If you did not have a 2026 Exchange agreement with CMS, you can't finish 2027 registration until the pause ends on February 1, 2027, unless CMS ends it earlier, extends it or changes it.",
      "Agents who had a 2026 agreement are not blocked by this pause. This is a plain-English summary, not legal or compliance advice. Check your own status in your CMS account.",
    ],
    sections: [
      {
        heading: "Who is affected",
        paragraphs: [
          "The rule covers agents and brokers without a Plan Year 2026 Exchange agreement who want to register with the federal Marketplace for 2027. That includes brand-new agents and agents who skipped 2026. It also covers state exchanges that use the federal platform.",
          "It does not affect registrations on state exchanges that run their own platforms. Agents who already had 2026 agreements can still complete 2027 registration.",
        ],
      },
      {
        heading: "Why it matters during open enrollment",
        paragraphs: [
          "HealthCare.gov now says to act by December 22 for January 1 coverage, and that Open Enrollment ends January 31 this year (checked December 16, 2026). The registration pause runs to February 1. So a new agent who wasn't registered for 2026 can't help with federal Marketplace enrollments for the whole 2027 Open Enrollment period.",
        ],
        bullets: [
          "New hires without a 2026 agreement can't write federal Marketplace business until February. Plan who works which leads.",
          "Your registered agents will carry those leads.",
          "State insurance regulators (NAIC) told CMS that carriers entering new areas for 2027 may not be able to meet demand if they can only use agents approved in 2026.",
        ],
      },
      {
        heading: "Other 2027 changes in the same rule",
        paragraphs: ["The rule also describes system changes that affect every registered agent."],
        bullets: [
          "Agents and brokers must renew their identity proofing and connect their CMS account through Login.gov or ID.me.",
          "Applications that involve an agent must include Social Security numbers or immigration document numbers CMS can verify for all applicants who are not newborns.",
          "Enhanced Direct Enrollment partners must get the consumer's electronic authorization before an agent acts on an application or enrollment.",
        ],
      },
      {
        heading: "What registered agents can do now",
        paragraphs: ["Most of the work is making sure nothing blocks you in the last days before a deadline."],
        bullets: [
          "Log in to your CMS account and confirm that your 2027 registration, training and identity proofing are complete.",
          "Contact people who want January 1 coverage first. On HealthCare.gov they need to act by December 22.",
          "Tell clients to expect an authorization request, so they approve it quickly.",
          "Check the dates for any state that runs its own exchange. They can differ.",
          "Make sure you have the right consent before you send marketing texts.",
        ],
      },
      {
        heading: "If you are a new agent",
        paragraphs: [
          "You can't complete federal Marketplace registration for 2027 until February 1, 2027, unless CMS changes the date. After Open Enrollment, people generally need a Special Enrollment Period to enroll through HealthCare.gov. If your state runs its own exchange platform, check that exchange's agent rules.",
        ],
      },
    ],
    keyTakeaways: [
      "The pause applies to agents without a Plan Year 2026 Exchange agreement.",
      "It is set to end February 1, 2027, unless CMS changes it.",
      "State exchanges that run their own platforms are not covered.",
      "HealthCare.gov now lists December 22 for January 1 coverage and January 31 for the end of Open Enrollment.",
    ],
    faq: [
      {
        question: "Does the moratorium stop me if I was registered for 2026?",
        answer: "No. It applies to agents and brokers without a Plan Year 2026 Exchange agreement.",
      },
      {
        question: "When does it end?",
        answer: "February 1, 2027, unless CMS lifts it earlier, extends it or changes it through a new Federal Register notice.",
      },
      {
        question: "Does it apply in states with their own exchange?",
        answer:
          "It does not affect registrations on state exchanges that run their own platforms. It does apply to state exchanges that use the federal platform.",
      },
      {
        question: "Can a new agent still help clients with off-Marketplace plans?",
        answer:
          "The rule covers registration with the federal Exchange. It does not address off-Marketplace sales. Check your state license and carrier appointments.",
      },
    ],
    relatedSlugs: ["open-enrollment-texting-campaign", "tcpa-compliance-texting-leads", "state-mini-tcpa-laws"],
    relatedPages: [
      { href: "/crm-for-aca-agents", label: "CRM for ACA agents" },
      { href: "/pricing", label: "Text2Sale plans and pricing" },
    ],
    sources: [
      { href: FEDERAL_REGISTER_MORATORIUM, label: "Federal Register 2026-19493 (CMS-9872-IFC), September 23, 2026" },
      { href: "https://www.healthcare.gov/quick-guide/dates-and-deadlines/", label: "HealthCare.gov: When can you get health insurance?" },
      { href: "https://content.naic.org/sites/default/files/naic-letter-agent-broker-moratorium-10.14.26.pdf", label: "NAIC letter to CMS, October 14, 2026" },
    ],
  },
];

export const BLOG_POSTS_20: BlogPost[] = ARTICLES.map((article) => {
  const text = [article.title, ...article.intro,
    ...article.sections.flatMap((section) => [section.heading, ...section.paragraphs, ...(section.bullets || [])]),
    ...article.keyTakeaways, ...article.faq.flatMap((item) => [item.question, item.answer])].join(" ");
  return { ...article, datePublished: "2026-12-16", dateModified: "2026-12-16",
    readMinutes: Math.max(1, Math.ceil(text.split(/\s+/).length / 200)) };
});
