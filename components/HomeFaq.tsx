import Link from "next/link";

// Homepage FAQ. The same list feeds the visible section below and the
// FAQPage JSON-LD in app/page.tsx: Google only honours FAQ markup whose
// questions and answers are shown on the page, so the two must never drift.

export type HomeFaqItem = {
  question: string;
  answer: string;
  link?: { href: string; label: string };
};

export const HOME_FAQ: HomeFaqItem[] = [
  {
    question: "What is Text2Sale?",
    answer:
      "Text2Sale is a sales and business outreach CRM for independent sales professionals, teams, and business owners. You upload lead lists, send SMS campaigns, manage two-way conversations in one inbox, and keep opt-in and opt-out records for TCPA and 10DLC compliance.",
    link: { href: "/mass-texting-crm", label: "How the mass texting CRM works" },
  },
  {
    question: "How much does Text2Sale cost?",
    answer:
      "Text2Sale Text is $39.99 per month with AI text replies included (Dialer $89.99, Complete $119.99). Outbound SMS is $0.015 per segment, inbound SMS is free, and AI replies are $0.020 each plus the outbound SMS segment charge. Standard calls are $0.025 per minute outbound and $0.015 per minute inbound, and AI-assisted calls are $0.18 per minute. A $500+ wallet purchase unlocks the $0.0135 volume SMS rate. New customers get a 14-day money-back guarantee on Text and Complete, starting the day carriers approve you to text, or a 7-day free trial on Dialer (card required, charged when the trial ends unless you cancel). There is no long-term contract.",
  },
  {
    question: "Is Text2Sale TCPA compliant?",
    answer:
      "Text2Sale gives you the tools compliant texting depends on: automatic STOP and HELP keyword handling, quiet-hours sending windows, opt-in records, and 10DLC brand and campaign registration. Compliance also depends on how you collect consent, so only text people who have agreed to hear from you.",
    link: { href: "/10dlc-compliant-texting", label: "Read about 10DLC compliant texting" },
  },
  {
    question: "Do I need 10DLC registration to use Text2Sale?",
    answer:
      "Yes. US carriers require 10DLC brand and campaign registration for business texting from local numbers. Text2Sale walks you through registration inside the dashboard. Approval usually takes a few business days and can take longer if carriers ask for changes to your campaign.",
  },
  {
    question: "Can I text leads from my own phone number?",
    answer:
      "Texts go out from local business numbers you buy inside Text2Sale, not from your personal cell. Each number is linked to your registered 10DLC campaign, and replies land in your shared inbox so you can answer from the dashboard.",
  },
  {
    question: "What does Text2Sale AI do?",
    answer:
      "AI text replies come with Text and Complete: they reply to inbound texts, handle common objections, qualify leads and book appointments that sync to Google Calendar. The AI receptionist for incoming calls comes with Dialer and Complete. AI usage is billed from the wallet ($0.02 per AI text reply plus SMS; $0.18 per AI receptionist minute). You can control AI workspace-wide or one conversation at a time.",
    link: { href: "/ai-texting-crm", label: "See the AI texting CRM" },
  },
];

export default function HomeFaq() {
  return (
    <section id="faq" className="public-theme border-b border-zinc-800 bg-black py-20">
      <div className="mx-auto max-w-3xl px-6">
        <h2 style={{ color: "#1e1b3a" }} className="text-3xl font-black tracking-tight md:text-4xl">Frequently asked questions</h2>
        <div className="mt-8 space-y-4">
          {HOME_FAQ.map((item) => (
            <div key={item.question} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
              <h3 className="text-lg font-bold text-white">{item.question}</h3>
              <p className="mt-3 leading-7 text-zinc-400">{item.answer}</p>
              {item.link && (
                <Link href={item.link.href} className="mt-3 inline-block text-sm font-semibold text-violet-400 hover:text-violet-300">
                  {item.link.label} →
                </Link>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
