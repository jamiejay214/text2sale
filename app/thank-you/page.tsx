"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import Logo from "@/components/Logo";
import { supabase } from "@/lib/supabase";
import { trackCheckout, type VerifiedCheckout } from "@/lib/track-checkout";
import { trialEndLabel } from "@/lib/trial";

export default function ThankYouPage() {
  const [firstName, setFirstName] = useState("");
  const [paymentState, setPaymentState] = useState<"checking" | "verified" | "unverified">("checking");
  const [trialEnds, setTrialEnds] = useState<string | null>(null);
  const [trial, setTrial] = useState(false);
  const [guarantee, setGuarantee] = useState(false);

  useEffect(() => {
    const firstNameTimer = window.setTimeout(() => {
      try {
        const saved = localStorage.getItem("textalot_signup_first_name");
        if (saved) setFirstName(saved);
      } catch {}
    }, 0);

    const controller = new AbortController();
    let retryTimer: number | undefined;
    async function verifyPayment() {
      try {
        const sessionId = new URLSearchParams(window.location.search).get("session_id");
        if (!sessionId) { setPaymentState("unverified"); return; }
        const { data: { session } } = await supabase.auth.getSession();
        if (controller.signal.aborted) return;
        if (!session) { setPaymentState("unverified"); return; }
        const response = await fetch("/api/checkout-conversion", {
          method: "POST", signal: controller.signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ sessionId }),
        });
        if (!response.ok) throw new Error("Payment verification failed");
        const checkout: VerifiedCheckout = await response.json();
        if (controller.signal.aborted) return;
        setPaymentState(checkout.verified ? "verified" : "unverified");
        if (checkout.verified && checkout.guarantee) setGuarantee(true);
        if (checkout.verified && checkout.trial) {
          setTrial(true);
          setTrialEnds(trialEndLabel(checkout.trialEndsAt));
        }
        if (!checkout.verified || !checkout.trackable || !/^(www\.)?text2sale\.com$/.test(window.location.hostname)) return;
        let attempts = 0;
        function reportWhenReady() {
          if (controller.signal.aborted) return;
          const pixel = (window as unknown as { fbq?: (...args: unknown[]) => void }).fbq;
          // Wait for the layout's afterInteractive pixel bootstrap instead of
          // silently losing the conversion when the effect runs first.
          let storage: Storage;
          try { storage = window.localStorage; } catch { return; }
          if (!trackCheckout(checkout, pixel, storage) && ++attempts < 60) {
            retryTimer = window.setTimeout(reportWhenReady, 500);
          }
        }
        reportWhenReady();
      } catch {
        if (!controller.signal.aborted) setPaymentState("unverified");
      }
    }
    void verifyPayment();
    return () => { controller.abort(); window.clearTimeout(firstNameTimer); window.clearTimeout(retryTimer); };
  }, []);

  return (
    <div className="public-theme relative min-h-screen overflow-hidden bg-zinc-950 text-white">
      {/* ambient gradient glow */}
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute left-1/2 top-0 h-[500px] w-[800px] -translate-x-1/2 rounded-full bg-amber-300/15 blur-[120px]" />
        <div className="absolute bottom-0 right-0 h-[400px] w-[600px] rounded-full bg-violet-500/10 blur-[120px]" />
      </div>

      <div className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center px-6 py-16">
        <div className="mb-8">
          <Logo />
        </div>

        {/* success check animation */}
        <div className="relative mb-8">
          <div className="absolute inset-0 animate-ping rounded-full bg-violet-500/40" />
          <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-violet-600 shadow-lg shadow-violet-500/40">
            <svg
              className="h-10 w-10 text-white"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M5 13l4 4L19 7"
              />
            </svg>
          </div>
        </div>

        <h1 className="text-center text-4xl font-bold tracking-tight sm:text-5xl">
          {paymentState === "verified" ? `Welcome to Text2Sale${firstName ? `, ${firstName}` : ""} 🎉` : "Your Text2Sale account"}
        </h1>
        <p className="mt-4 max-w-xl text-center text-lg text-zinc-400">
          {paymentState === "checking" ? "Checking your payment confirmation…" : paymentState === "verified"
            ? trial
              ? `Your 7-day free trial has started. Your card is charged ${trialEnds ? `on ${trialEnds}` : "when the trial ends"} unless you cancel before then. Set up your account now so you can start calling.`
              : guarantee
              ? "Your payment is confirmed. Set up your account now so we can send your registration to the carriers. Your 14-day money-back guarantee starts the day they approve you."
              : "Your payment is confirmed. Complete messaging setup to prepare your first campaign."
            : "We could not verify a completed payment from this link. Open your dashboard to check your subscription before trying another payment."}
        </p>

        {/* One way forward: the guided setup covers everything else. */}
        <div className="mt-12 flex flex-col items-center gap-3">
          <Link
            href="/dashboard?setup=1"
            className="rounded-2xl px-8 py-4 text-base font-semibold transition hover:brightness-110"
            style={{ background: "#613ca9", color: "#fff" }}
          >
            Set up my account →
          </Link>
          <p className="text-center text-sm text-zinc-400">
            We&apos;ll take you through it one step at a time. Have your IRS EIN letter handy if you plan to text.
          </p>
        </div>

        <p className="mt-8 text-center text-xs text-zinc-600">
          Need help getting started? Email{" "}
          <a
            href="mailto:support@text2sale.com"
            className="text-zinc-400 hover:text-amber-300"
          >
            support@text2sale.com
          </a>
        </p>
      </div>
    </div>
  );
}
