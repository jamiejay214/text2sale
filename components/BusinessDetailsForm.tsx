"use client";

import React, { useEffect, useRef, useState } from "react";
import { INDUSTRY_CHOICES, industryChoice } from "@/lib/industries";
import { EMPTY_BUSINESS_FORM, businessFormProblem, type BusinessFormValues } from "@/lib/setup-flow";
import { formatPhoneNumber } from "@/lib/auth";

// ── Business details ───────────────────────────────────────────────────────
//
// The fields a customer fills in to get texting activated. The guided setup
// (components/workspace/SetupWizard.tsx) shows them one group at a time and
// Settings → Messaging setup shows them all, from the same components.
//
// Everything after this form is automatic: the website is built, the
// business is registered, the campaign is filed and a number is attached. For
// someone without a website that includes picking an address for it, so the
// form offers real, available domains with their price instead of telling
// the customer to go and buy one elsewhere and edit DNS records.

export { EMPTY_BUSINESS_FORM, businessFormProblem, type BusinessFormValues };

export function formatEin(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 9);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

const digitsOnly = (v: string) => v.replace(/\D/g, "");

type Suggestion = { domain: string; price: number; renewalPrice?: number | null };

const INPUT =
  "w-full rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-2.5 text-sm outline-none focus:border-violet-500";
const LABEL = "mb-1 block text-xs font-medium text-zinc-400";

export function DomainPicker({
  values,
  onChange,
  authFetch,
}: {
  values: BusinessFormValues;
  onChange: (patch: Partial<BusinessFormValues>) => void;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
}) {
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [registrarAvailable, setRegistrarAvailable] = useState(true);
  const [registrarProblem, setRegistrarProblem] = useState("");
  const [error, setError] = useState("");
  const searchedFor = useRef("");

  const name = values.businessName.trim();

  const search = async (force = false) => {
    if (name.length < 3) return;
    const key = `${name}|${values.industry}`;
    if (!force && searchedFor.current === key) return;
    searchedFor.current = key;
    setLoading(true);
    setError("");
    setRegistrarProblem("");
    try {
      const res = await authFetch("/api/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "suggest", businessName: name, industry: values.industry || undefined }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || "Couldn't look up addresses right now.");
        return;
      }
      setSuggestions(data.suggestions || []);
      setRegistrarAvailable(data.registrarAvailable !== false);
      setRegistrarProblem(data.registrarAvailable === false ? data.registrarProblem || "Automatic domain registration is temporarily unavailable." : "");
      // Keep a previous choice only if it is still on offer.
      // A saved choice may be days old, so it also takes today's price.
      if (values.domainRequest) {
        const offer = (data.suggestions || []).find((s: Suggestion) => s.domain === values.domainRequest!.domain);
        if (!offer) onChange({ domainRequest: null });
        else if (offer.price !== values.domainRequest.price) onChange({ domainRequest: { domain: offer.domain, price: offer.price } });
      }
    } catch {
      setError("Couldn't look up addresses right now.");
    } finally {
      setLoading(false);
    }
  };

  // Look up addresses once the business name settles, without hammering the
  // registrar on every keystroke.
  useEffect(() => {
    if (values.existingDomain || name.length < 3) return;
    const t = window.setTimeout(() => void search(false), 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, values.industry, values.existingDomain]);

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-violet-800/40 bg-violet-950/20 p-3 text-xs text-violet-200/90">
        Carriers need a real website for your business. We build it for you — homepage, text sign-up form, privacy policy and
        terms, filled in with your details — and put it on its own web address.
      </div>

      {values.existingDomain ? (
        <p className="rounded-xl border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300">
          Your website address: <span className="font-medium text-white">{values.existingDomain}</span>
          <span className="mt-0.5 block text-xs text-zinc-400">Already registered for you by Text2Sale. We&apos;ll keep using it.</span>
        </p>
      ) : (
        <>
          <div className="flex items-center justify-between">
            <span className={LABEL + " mb-0"}>Choose your website address *</span>
            <button type="button" onClick={() => void search(true)} disabled={loading || name.length < 3} className="text-[11px] text-violet-400 hover:text-violet-300 disabled:opacity-40">
              {loading ? "Searching…" : "Search again"}
            </button>
          </div>
          {name.length < 3 && <p className="text-xs text-zinc-500">Enter your business name first and we&apos;ll find available addresses.</p>}
          {error && <p className="text-xs text-red-400">{error}</p>}
          <div className="space-y-1.5">
            {suggestions.map((s) => {
              const selected = values.domainRequest?.domain === s.domain;
              return (
                <button
                  key={s.domain}
                  type="button"
                  onClick={() => onChange({ domainRequest: { domain: s.domain, price: s.price } })}
                  className={`flex w-full items-center justify-between rounded-xl border px-4 py-2.5 text-left text-sm transition ${
                    selected ? "border-violet-500 bg-violet-500/10" : "border-zinc-700 text-zinc-300 hover:border-zinc-500"
                  }`}
                >
                  <span className={selected ? "font-semibold" : "font-medium"} style={{ color: "var(--v2-ink)" }}>{selected ? "✓ " : ""}{s.domain}</span>
                  <span className="text-xs text-zinc-400">${s.price.toFixed(2)} first year{s.renewalPrice ? ` · then $${s.renewalPrice.toFixed(2)}/yr` : ""}</span>
                </button>
              );
            })}
            {!loading && suggestions.length === 0 && name.length >= 3 && !error && (
              <p className="text-xs text-zinc-500">No suggestions yet — try &ldquo;Search again&rdquo;.</p>
            )}
          </div>
          {values.domainRequest && (
            <p className="text-xs text-zinc-400">
              ${values.domainRequest.price.toFixed(2)} is charged from your balance when we register {values.domainRequest.domain}. If your balance is short, we&apos;ll
              ask you to add funds and finish by ourselves. It renews each year from your balance about 45 days before it expires
              {(() => { const renewal = suggestions.find((s) => s.domain === values.domainRequest?.domain)?.renewalPrice; return renewal ? ` ($${renewal.toFixed(2)}/yr)` : ""; })()}; we&apos;ll email you if your balance is short.
            </p>
          )}
        </>
      )}

      {!registrarAvailable && !values.existingDomain && (
        <div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3 text-[11px] leading-relaxed text-amber-200">
          <strong className="block text-amber-100">We couldn&apos;t reach the domain registrar.</strong>
          Your choice has not changed and nothing was purchased. {registrarProblem || "Try Search again in a moment."}
        </div>
      )}
    </div>
  );
}

export function IndustryField({ values, onChange }: { values: BusinessFormValues; onChange: (patch: Partial<BusinessFormValues>) => void }) {
  return (
    <div>
      <label className={LABEL} htmlFor="setup-industry">Industry *</label>
      <select id="setup-industry" className={INPUT} value={industryChoice(values.industry)} onChange={(e) => onChange({ industry: e.target.value })}>
        <option value="">Select your industry…</option>
        {INDUSTRY_CHOICES.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </optgroup>
        ))}
      </select>
      <p className="mt-1 text-xs text-zinc-400">If you sell health insurance, choose Health Insurance, not Healthcare. Healthcare is for clinics and medical offices.</p>
    </div>
  );
}

/** Legal name, type and EIN. */
export default function BusinessFields({ values, onChange }: { values: BusinessFormValues; onChange: (patch: Partial<BusinessFormValues>) => void }) {
  const einBad = values.ein !== "" && digitsOnly(values.ein).length !== 9;
  return (
    <div className="space-y-3">
      <div>
        <label className={LABEL}>Legal Business Name *</label>
        <input className={INPUT} placeholder="e.g. Johnson Health Insurance LLC" value={values.businessName} onChange={(e) => onChange({ businessName: e.target.value })} />
        <p className="mt-1 text-xs text-zinc-400">Exactly as it appears on your IRS EIN letter. If the letter is in your own name, enter your full name and choose sole proprietor.</p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Business Type *</label>
          <select className={INPUT} value={values.businessType} onChange={(e) => onChange({ businessType: e.target.value as BusinessFormValues["businessType"] })}>
            <option value="">Select…</option>
            <option value="sole_proprietor">Sole proprietor (just me)</option>
            <option value="llc">LLC</option>
            <option value="corporation">Corporation</option>
            <option value="partnership">Partnership</option>
            <option value="non_profit">Non-Profit</option>
          </select>
        </div>
        <div>
          <label className={LABEL}>EIN (Tax ID) *</label>
          <input
            className={`${INPUT} ${einBad ? "border-red-500/60" : ""}`}
            inputMode="numeric"
            placeholder="XX-XXXXXXX"
            value={values.ein}
            onChange={(e) => onChange({ ein: formatEin(e.target.value) })}
          />
          {einBad && <p className="mt-1 text-[10px] text-red-400">EIN must be 9 digits (XX-XXXXXXX).</p>}
          <p className="mt-1 text-xs text-zinc-400">No EIN yet? It&apos;s free from the IRS and takes about 10 minutes. See how to get one below.</p>
        </div>
      </div>

      <details className="rounded-lg border border-violet-200 px-3 py-2 text-xs" style={{ background: "#f8f5ff", color: "#2e2a4a" }}>
        <summary className="cursor-pointer font-semibold text-violet-700">Don&apos;t have an EIN? How to get one (free)</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Go to <a href="https://www.irs.gov/businesses/small-businesses-self-employed/apply-for-an-employer-identification-number-ein-online" target="_blank" rel="noopener noreferrer" className="font-semibold text-violet-700 underline">the official IRS EIN application</a>. It is free. Never pay a site that charges for it.</li>
          <li>Have ready: your business&apos;s exact legal name, type (LLC, corporation, etc.), address, start date, and the owner&apos;s name and Social Security number (or ITIN).</li>
          <li>If you have an LLC or corporation, register it with your state first so the names match.</li>
          <li>Answer the questions, submit, and choose to receive your confirmation letter online.</li>
          <li>You get the 9-digit number right away. Save the confirmation letter (CP 575) as a PDF, then enter the EIN above and upload the letter under Messaging setup.</li>
        </ol>
        <p className="mt-2">The IRS online application is open weekdays only (7am to 10pm ET). <a href="/blog/how-to-apply-for-an-ein" target="_blank" rel="noopener" className="font-semibold text-violet-700 underline">Full step-by-step guide</a></p>
      </details>
    </div>
  );
}

/** Address, phone, email and the optional details. */
export function ContactFields({ values, onChange }: { values: BusinessFormValues; onChange: (patch: Partial<BusinessFormValues>) => void }) {
  const phoneBad = values.contactPhone !== "" && digitsOnly(values.contactPhone).replace(/^1(?=\d{10}$)/, "").length !== 10;
  return (
    <div className="space-y-3">
      <div>
        <label className={LABEL}>Business Address *</label>
        <input className={INPUT} placeholder="123 Main St, Suite 100" value={values.businessAddress} onChange={(e) => onChange({ businessAddress: e.target.value })} />
        <p className="mt-1 text-xs text-zinc-400">Must match your IRS records exactly, or carriers reject the registration.</p>
      </div>

      <div className="grid grid-cols-6 gap-2">
        <div className="col-span-3">
          <label className={LABEL}>City *</label>
          <input className={INPUT} value={values.businessCity} onChange={(e) => onChange({ businessCity: e.target.value })} />
        </div>
        <div className="col-span-1">
          <label className={LABEL}>State *</label>
          <input className={`${INPUT} uppercase`} maxLength={2} placeholder="FL" value={values.businessState} onChange={(e) => onChange({ businessState: e.target.value.toUpperCase() })} />
        </div>
        <div className="col-span-2">
          <label className={LABEL}>ZIP *</label>
          <input className={INPUT} inputMode="numeric" value={values.businessZip} onChange={(e) => onChange({ businessZip: e.target.value })} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Business Phone *</label>
          <input
            type="tel"
            inputMode="tel"
            className={`${INPUT} ${phoneBad ? "border-red-500/60" : ""}`}
            placeholder="(555) 555-5555"
            value={values.contactPhone}
            onChange={(e) => onChange({ contactPhone: formatPhoneNumber(e.target.value) })}
          />
          {phoneBad && <p className="mt-1 text-[10px] text-red-400">Enter a 10-digit US phone number.</p>}
        </div>
        <div>
          <label className={LABEL}>Business Email *</label>
          <input type="email" className={INPUT} placeholder="you@yourbusiness.com" value={values.contactEmail} onChange={(e) => onChange({ contactEmail: e.target.value })} />
        </div>
      </div>

      <div>
        <label className={LABEL}>What does your business do? (optional)</label>
        <textarea
          className={INPUT}
          rows={2}
          maxLength={500}
          placeholder="We help families find affordable coverage that fits their needs…"
          value={values.businessDescription}
          onChange={(e) => onChange({ businessDescription: e.target.value })}
        />
        <p className="mt-1 text-xs text-zinc-400">Shown at the top of your website. Leave blank and we&apos;ll write a standard one.</p>
      </div>

      <div>
        <label className={LABEL}>Preferred area code for your number (optional)</label>
        <input
          className={`${INPUT} w-28`}
          inputMode="numeric"
          maxLength={3}
          placeholder="954"
          value={values.areaCode}
          onChange={(e) => onChange({ areaCode: e.target.value.replace(/\D/g, "").slice(0, 3) })}
        />
      </div>
    </div>
  );
}

/** The whole form on one page, for Settings. */
export function BusinessDetailsForm({
  values,
  onChange,
  authFetch,
}: {
  values: BusinessFormValues;
  onChange: (patch: Partial<BusinessFormValues>) => void;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
}) {
  return (
    <div className="space-y-3">
      <IndustryField values={values} onChange={onChange} />
      <BusinessFields values={values} onChange={onChange} />
      <ContactFields values={values} onChange={onChange} />
      <div>
        <label className="mb-1.5 block text-xs font-medium text-zinc-400">Your website *</label>
        <DomainPicker values={values} onChange={onChange} authFetch={authFetch} />
      </div>
    </div>
  );
}
