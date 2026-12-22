"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import BusinessFields, { ContactFields, DomainPicker, IndustryField } from "@/components/BusinessDetailsForm";
import EINCertificateUpload from "@/components/EINCertificateUpload";
import { authFetch } from "@/lib/auth-fetch";
import { isTrialing, planIncludes, planKeyOf } from "@/lib/entitlements";
import { PLANS } from "@/lib/plans";
import {
  DETAIL_STEPS, detailsPending, detailStepProblem, fundsNeeded, initialBusinessForm, nextSetupStep, setupCost, setupSteps,
  type BusinessFormValues, type DetailStep, type SetupStep,
} from "@/lib/setup-flow";
import { fetchProfile } from "@/lib/supabase-data";
import { GUARANTEE_DAYS, trialEndLabel } from "@/lib/trial";
import type { Profile } from "@/lib/types";
import type { WorkspaceTab } from "@/components/WorkspaceNavigation";
import styles from "./SetupWizard.module.css";

type Props = {
  profile: Profile;
  onProfile: (profile: Profile) => void;
  onNavigate: (tab: WorkspaceTab, subtab?: string) => void;
  /** Leave the setup; it opens again on a later visit if anything is unfinished. */
  onClose: () => void;
  /** Back from paying for wallet funds. */
  paid?: boolean;
};

const TITLES: Record<SetupStep, { short: string; title: string; text: string }> = {
  industry: { short: "Industry", title: "What do you do?", text: "We use this to write your website and carrier registration, so pick the closest match." },
  business: { short: "Business", title: "Your business and EIN", text: "Copy these exactly from your IRS EIN letter. Carriers reject registrations that don't match it." },
  contact: { short: "Contact", title: "Address and contact details", text: "Use the address on your IRS letter. The phone and email appear on your website." },
  website: { short: "Website", title: "Pick your website address", text: "Carriers check that your business has a website. We build it for you." },
  funds: { short: "Funds", title: "Add funds to your wallet", text: "" },
  done: { short: "Finish", title: "You're all set", text: "" },
};

const money = (n: number) => `$${n.toFixed(2)}`;

export default function SetupWizard({ profile, onProfile, onNavigate, onClose, paid = false }: Props) {
  const steps = setupSteps(profile);
  const texting = planIncludes(profile, "texting");
  const [form, setForm] = useState<BusinessFormValues>(() => initialBusinessForm(profile));
  const [step, setStep] = useState<SetupStep>(() => nextSetupStep(profile, form));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [leaveAnyway, setLeaveAnyway] = useState(false);
  const [hasLetter, setHasLetter] = useState<boolean | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const change = (patch: Partial<BusinessFormValues>) => { setError(""); setForm((current) => ({ ...current, ...patch })); };
  const go = (next: SetupStep) => { setError(""); setStep(next); };

  useEffect(() => { heading.current?.focus(); window.scrollTo({ top: 0 }); }, [step]);

  const short = fundsNeeded(profile);
  // Stripe tells the server about a payment a moment after the customer is
  // back, so look for the new balance for a little while.
  const [checksLeft, setChecksLeft] = useState(paid ? 12 : 0);
  useEffect(() => {
    if (step !== "funds" || !short || checksLeft <= 0) return;
    const timer = window.setTimeout(async () => {
      const latest = await fetchProfile(profile.id).catch(() => null);
      if (latest) onProfile(latest);
      setChecksLeft((n) => n - 1);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [step, short, checksLeft, profile.id, onProfile]);

  const save = async () => {
    const response = await authFetch("/api/onboarding/setup", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft: form }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) throw new Error(data.error || "We couldn't save that. Please try again.");
  };

  const submit = async () => {
    const response = await authFetch("/api/register-10dlc", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: profile.id, action: "register_brand", ...form }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) throw new Error(data.error || "Could not submit your business details.");
    return fetchProfile(profile.id);
  };

  const next = async () => {
    const problem = detailStepProblem(step as DetailStep, form);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    try {
      await save();
      if (!texting) { go("funds"); return; }
      if (step !== "website") { go(DETAIL_STEPS[DETAIL_STEPS.indexOf(step as DetailStep) + 1]); return; }
      // An earlier answer can still be missing if they came back to an old draft.
      const missing = DETAIL_STEPS.find((item) => detailStepProblem(item, form));
      if (missing) { go(missing); setError(detailStepProblem(missing, form) || ""); return; }
      const latest = await submit();
      if (latest) onProfile(latest);
      go(latest && !fundsNeeded(latest) ? "done" : "funds");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Something went wrong. Please try again.");
    } finally { setBusy(false); }
  };

  const finishLater = async () => {
    if (leaveAnyway || step === "funds" || (texting && !detailsPending(profile))) { onClose(); return; }
    setBusy(true); setError("");
    try {
      await save();
      // So "Continue setup" in this same visit starts from what was just saved.
      const latest = await fetchProfile(profile.id);
      if (latest) onProfile(latest);
      onClose();
    }
    catch { setLeaveAnyway(true); setError("We couldn't save this screen. Try again, or press Finish later once more to leave without it."); }
    finally { setBusy(false); }
  };

  const index = steps.indexOf(step);
  const editing = (DETAIL_STEPS as readonly string[]).includes(step);
  const { text } = TITLES[step];
  // Don't call it finished while something still holds them up.
  const title = step === "done" && (short || (texting && hasLetter === false)) ? "Almost there" : TITLES[step].title;

  return (
    <div className={styles.shell}>
      <ol className={styles.progress} aria-label="Setup progress">
        {steps.map((item, i) => (
          <li key={item} className={i < index ? styles.past : i === index ? styles.current : ""} aria-current={i === index ? "step" : undefined}>
            <span>{i < index ? <Check size={13} aria-hidden="true" /> : i + 1}</span><small>{TITLES[item].short}</small>
          </li>
        ))}
      </ol>
      <section className={styles.card} aria-busy={busy}>
        <p className={styles.count}>Step {index + 1} of {steps.length}</p>
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        {text && <p className={styles.intro}>{text}</p>}

        {step === "industry" && <IndustryField values={form} onChange={change} />}
        {step === "business" && <>
          <BusinessFields values={form} onChange={change} />
          <div className={styles.letter}>
            <p><strong>Upload your EIN letter.</strong> You can&apos;t send texts until it&apos;s here. If you don&apos;t have it handy, keep going and add it later.</p>
            <EINCertificateUpload userId={profile.id} authFetch={authFetch} onStatus={setHasLetter} />
          </div>
        </>}
        {step === "contact" && <ContactFields values={form} onChange={change} />}
        {step === "website" && <DomainPicker values={form} onChange={change} authFetch={authFetch} />}
        {step === "funds" && <Funds profile={profile} waiting={checksLeft > 0} paid={paid} />}
        {step === "done" && <Done profile={profile} hasLetter={hasLetter} onLetter={setHasLetter} onNavigate={(tab, subtab) => { onClose(); onNavigate(tab, subtab); }} />}

        {error && <p role="alert" className={styles.error}>{error}</p>}

        <footer className={styles.footer}>
          {editing && index > 0 && <button type="button" className="v2-btn" disabled={busy} onClick={() => go(steps[index - 1])}><ArrowLeft size={15} aria-hidden="true" /> Back</button>}
          <span />
          {step !== "done" && <button type="button" className={styles.later} disabled={busy} onClick={() => void finishLater()}>Finish later</button>}
          {editing && <button type="button" className="v2-btn v2-btn-primary" disabled={busy} onClick={() => void next()}>
            {busy ? "Saving…" : step === "website" ? "Create my website" : "Continue"} {!busy && <ArrowRight size={15} aria-hidden="true" />}
          </button>}
          {step === "funds" && <button type="button" className={short ? "v2-btn" : "v2-btn v2-btn-primary"} onClick={() => go("done")}>{short ? "Skip for now" : "Continue"}</button>}
          {step === "done" && <button type="button" className="v2-btn" onClick={onClose}>Go to my dashboard</button>}
        </footer>
      </section>
    </div>
  );
}

function Funds({ profile, waiting, paid }: { profile: Profile; waiting: boolean; paid: boolean }) {
  const texting = planIncludes(profile, "texting");
  const cost = setupCost(profile);
  const wallet = Number(profile.wallet_balance) || 0;
  const short = fundsNeeded(profile);
  // Round up to a whole $5 so the first choice always covers setup.
  const least = Math.max(10, Math.ceil(Math.max(0, cost.total - wallet) / 5) * 5);
  const amounts = [...new Set([least, 25, 50, 100])].filter((n) => n >= least).sort((a, b) => a - b).slice(0, 4);
  const [amount, setAmount] = useState(amounts.find((n) => n >= 25) ?? least);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pay = async () => {
    setBusy(true); setError("");
    try {
      const response = await authFetch("/api/create-checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, userId: profile.id, returnTo: "setup" }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.url) throw new Error(data.error || "Checkout could not be opened. Please try again.");
      window.location.assign(data.url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Checkout could not be opened. Please try again.");
      setBusy(false);
    }
  };

  if (!short) return <p className={styles.good}><Check size={16} aria-hidden="true" /> Your wallet has {money(wallet)}, which covers your setup.</p>;
  if (paid && waiting) return <p className={styles.intro} role="status">Thanks. We&apos;re waiting for your payment to reach your wallet. This usually takes a few seconds.</p>;
  return <>
    {paid && <p className={styles.intro} role="status">Your balance hasn&apos;t updated yet. If you just paid, don&apos;t pay again: press Skip for now and check your wallet in a few minutes.</p>}
    <p className={styles.intro}>
      Your subscription is separate. The wallet is prepaid and covers {texting ? "your website, phone number and texts" : "your phone number and call minutes"}.
      {texting ? " Without it, we can't set up your website or finish your registration." : ""}
    </p>
    <dl className={styles.costs}>
      {cost.website > 0 && <div><dt>Website address, first year</dt><dd>{money(cost.website)}</dd></div>}
      {cost.number > 0 && <div><dt>Phone number, per month</dt><dd>{money(cost.number)}</dd></div>}
      <div><dt>In your wallet now</dt><dd>{money(wallet)}</dd></div>
    </dl>
    {texting && isTrialing(profile) && <p className={styles.note}>We don&apos;t buy your website until your free trial ends and your first payment goes through.</p>}
    <div className={styles.amounts} role="radiogroup" aria-label="Amount to add">
      {amounts.map((n) => <button key={n} type="button" role="radio" aria-checked={amount === n} className={amount === n ? styles.picked : ""} onClick={() => setAmount(n)}>${n}</button>)}
    </div>
    <button type="button" className="v2-btn v2-btn-primary" disabled={busy} onClick={() => void pay()}>{busy ? "Opening checkout…" : `Add $${amount}`}</button>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </>;
}

function Done({ profile, hasLetter, onLetter, onNavigate }: {
  profile: Profile; hasLetter: boolean | null; onLetter: (has: boolean) => void; onNavigate: Props["onNavigate"];
}) {
  const plan = PLANS[planKeyOf(profile)];
  const texting = planIncludes(profile, "texting");
  const calling = planIncludes(profile, "calling");
  const trial = isTrialing(profile);
  const ends = trialEndLabel(profile.plan?.trialEndsAt);
  const short = fundsNeeded(profile);
  return <>
    <ul className={styles.next}>
      {trial && <li>{profile.plan?.trialCancels
        ? `Your free trial ends${ends ? ` on ${ends}` : ""} and is set to cancel, so you won't be charged.`
        : `Your free trial runs ${ends ? `until ${ends}` : "for 7 days"}. Your card is then charged $${plan.price} for ${plan.name}.`}</li>}
      {texting && <li>{trial ? "After your first payment, we" : "We"} put your website online and register your business with the carriers. You don&apos;t need to do anything.</li>}
      {texting && <li>Carriers usually take about 4 business days to approve you. Then we connect your number and you can text.</li>}
      {texting && !trial && profile.plan?.guarantee && <li>Your {GUARANTEE_DAYS}-day money-back guarantee starts the day they approve you.</li>}
      {calling && <li>You can make calls as soon as you have a phone number and funds.</li>}
      {short && <li className={styles.warn}>Your wallet is still short, so {texting ? "your website and registration will wait" : "you can't call yet"}. <button type="button" onClick={() => onNavigate("settings", "billing")}>Add funds</button></li>}
    </ul>
    {texting && hasLetter !== true && <div className={styles.letter}>
      <p><strong>Don&apos;t forget your EIN letter.</strong> You can&apos;t send texts until you upload it.</p>
      <EINCertificateUpload userId={profile.id} authFetch={authFetch} onStatus={onLetter} />
    </div>}
    <div className={styles.actions}>
      {!texting && <button type="button" className="v2-btn v2-btn-primary" onClick={() => onNavigate("settings", "numbers")}>Get a phone number</button>}
      <button type="button" className={texting ? "v2-btn v2-btn-primary" : "v2-btn"} onClick={() => onNavigate("upload")}>Import my leads</button>
    </div>
  </>;
}
