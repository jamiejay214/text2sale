"use client";

// Marketing Agent panel: the latest run of the owner's scheduled AI Marketing
// Agent (top actions, items waiting for approval, site health, new client
// leads, blog drafts) plus a message box with one-tap Approve and Go live buttons; a watcher on the owner's Mac starts the agent on new messages within about a minute and publishes approved changes when a message says "go live".

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot, CheckCircle2, ChevronDown, Clock, FileText, HelpCircle, ListChecks, Rocket, Send, ShieldCheck, Target, ThumbsUp, Users,
} from "lucide-react";
import { Panel } from "./CommandKit";

type TopAction = { title: string; detail?: string; site?: string };
type Approval = { n: number; site?: string; change: string; proof?: string; risk?: string; effort?: string };
type SiteHealth = {
  id: string; name: string; url: string; pages_checked: number; sitemap_urls: number; broken: number;
  issue_counts: Record<string, number>; speed_mobile?: number | null; speed_source?: string;
};
type LeadCount = { site: string; name: string; new_this_run: number; total: number; file?: string };
type BlogDraft = { site: string; title: string; file?: string };
type RunData = {
  top_actions?: TopAction[]; approvals?: Approval[]; sites?: SiteHealth[]; leads?: LeadCount[];
  blog_drafts?: BlogDraft[]; unverified?: string[]; report_file?: string;
};
type Run = { run_key: string; run_at: string; run_type: string; headline: string; data?: RunData; report_md?: string };
type Message = {
  id: string; created_at: string; body: string; status: "new" | "answered";
  reply: string | null; replied_at: string | null; answered_in_run: string | null;
};

const ACCENT = "#f472b6";

function when(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function SiteTag({ site }: { site?: string }) {
  if (!site) return null;
  return <span className="mr-1.5 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-white/50">{site}</span>;
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-white/5 bg-white/[0.02] p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/50">{icon}{title}</div>
      {children}
    </div>
  );
}

export default function MarketingAgent({ token, demo, scope }: { token: string | null; demo: boolean; scope: string }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [picked, setPicked] = useState<string>("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [showReport, setShowReport] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!token || demo) return;
    try {
      const qs = picked ? `?run=${encodeURIComponent(picked)}` : "";
      const res = await fetch(`/api/command-center/marketing-agent${qs}`, {
        headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal,
      });
      if (!res.ok) throw new Error();
      const body = await res.json();
      setRuns(body.runs || []);
      setRun(body.run || null);
      setMessages(body.messages || []);
      setError("");
      setLoaded(true);
    } catch {
      if (!signal?.aborted) setError("The Marketing Agent panel couldn't refresh. Try again.");
    }
  }, [token, demo, picked]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(controller.signal); }, 60_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [load]);

  const send = async (preset?: string) => {
    const text = (preset ?? draft).trim();
    if (!text || !token || sending) return;
    setSending(true);
    try {
      const res = await fetch("/api/command-center/marketing-agent", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Couldn't send. Try again.");
      setMessages((m) => [body.message, ...m]);
      if (preset === undefined) setDraft("");
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setSending(false);
    }
  };

  // One-tap buttons on each waiting item. The words matter: the watcher on the owner's Mac
  // starts a go-live run only for messages that say "go live"; "Approve" only prepares.
  const label = (a: Approval) => `#${a.n} (${a.change.replace(/\s+/g, " ").slice(0, 90)})`;
  const approve = (a: Approval) => void send(`Approve ${label(a)}`);
  const goLive = (a: Approval) => {
    const where = a.site === "aibusinessgrowth" ? "\n\nAI Business Growth can't be published from here yet; the agent will prepare it and tell you." : "";
    if (window.confirm(`Put this live on the website now?\n\n#${a.n} ${a.change}${where}\n\nThe agent publishes it, checks the live page and replies here.`)) {
      void send(`Go live ${label(a)}`);
    }
  };

  // When one business is selected, show that business's items (plus items for all sites).
  const data: RunData = useMemo(() => run?.data || {}, [run]);
  const inScope = useCallback((site?: string) => scope === "all" || !site || site === scope, [scope]);
  const view = useMemo(() => ({
    top: (data.top_actions || []).filter((a) => inScope(a.site)),
    approvals: (data.approvals || []).filter((a) => inScope(a.site)),
    sites: (data.sites || []).filter((s) => inScope(s.id)),
    leads: (data.leads || []).filter((l) => inScope(l.site)),
    blogs: (data.blog_drafts || []).filter((b) => inScope(b.site)),
  }), [data, inScope]);

  if (demo) return null;

  return (
    <div id="marketing-agent" className="mb-5 scroll-mt-4">
      <Panel
        title="Marketing Agent"
        glow={ACCENT}
        right={
          runs.length > 0 ? (
            <select
              aria-label="Choose a report"
              value={picked || run?.run_key || ""}
              onChange={(e) => { setPicked(e.target.value); setShowReport(false); }}
              className="rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-[11px] text-white/80"
            >
              {runs.map((r) => (
                <option key={r.run_key} value={r.run_key}>{when(r.run_at)} · {r.run_type}</option>
              ))}
            </select>
          ) : undefined
        }
      >
        {error && <div className="mb-3 rounded-lg border border-amber-400/30 bg-amber-400/10 p-2 text-xs text-amber-200" role="alert">{error}</div>}

        {!run ? (
          <div className="py-6 text-center text-xs text-white/40">
            {loaded ? "No reports yet. The agent posts here after each run (7 AM and 8 PM)." : "Loading…"}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ background: `${ACCENT}1f`, color: ACCENT }}><Bot className="h-4 w-4" /></span>
              <div>
                <div className="text-sm font-semibold text-white">{run.headline}</div>
                <div className="text-[11px] text-white/40">{run.run_type} report · {when(run.run_at)}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <Section icon={<Target className="h-3.5 w-3.5" />} title="Top actions">
                {view.top.length === 0 ? <div className="text-xs text-white/30">Nothing for this business in this report.</div> : (
                  <ol className="space-y-2">
                    {view.top.map((a, i) => (
                      <li key={i} className="text-xs text-white/80">
                        <span className="font-semibold text-white">{i + 1}. </span><SiteTag site={a.site} />{a.title}
                        {a.detail && <div className="mt-0.5 text-[11px] text-white/45">{a.detail}</div>}
                      </li>
                    ))}
                  </ol>
                )}
              </Section>

              <Section icon={<ListChecks className="h-3.5 w-3.5" />} title={`Waiting for your approval (${view.approvals.length})`}>
                {view.approvals.length === 0 ? <div className="text-xs text-white/30">Nothing waiting.</div> : (
                  <ul className="space-y-2">
                    {view.approvals.map((a) => (
                      <li key={a.n} className="text-xs text-white/80">
                        <span className="font-semibold text-white">#{a.n} </span><SiteTag site={a.site} />{a.change}
                        <div className="mt-0.5 text-[11px] text-white/45">
                          {[a.proof && `Proof: ${a.proof}`, a.risk && `Risk: ${a.risk}`, a.effort && `Effort: ${a.effort}`].filter(Boolean).join(" · ")}
                        </div>
                        <div className="mt-1.5 flex gap-1.5">
                          <button
                            onClick={() => approve(a)}
                            disabled={sending || !token}
                            className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[11px] text-white/80 hover:bg-white/[0.08] disabled:opacity-40"
                          >
                            <ThumbsUp className="h-3 w-3" /> Approve
                          </button>
                          <button
                            onClick={() => goLive(a)}
                            disabled={sending || !token}
                            className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                            style={{ background: `linear-gradient(180deg, ${ACCENT}, #db2777)` }}
                          >
                            <Rocket className="h-3 w-3" /> Go live
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {view.approvals.length > 0 && <div className="mt-2 text-[11px] text-white/40">Approve = the agent gets it ready and tells you. Go live = it publishes it, checks the live page and replies here. You can also type “Go live #1 and #3” or “Undo #1”.</div>}
              </Section>
            </div>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              <Section icon={<Users className="h-3.5 w-3.5" />} title="New client leads">
                {view.leads.length === 0 ? <div className="text-xs text-white/30">None in this report.</div> : (
                  <ul className="space-y-1.5">
                    {view.leads.map((l) => (
                      <li key={l.site} className="flex items-center justify-between text-xs">
                        <span className="text-white/80">{l.name}</span>
                        <span className="font-mono text-white"><span style={{ color: ACCENT }}>+{l.new_this_run} new</span> <span className="text-white/40">· {l.total} total</span></span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-2 text-[10px] text-white/30">Spreadsheets: Desktop › AI Marketing Agent › client-leads</div>
              </Section>

              <Section icon={<ShieldCheck className="h-3.5 w-3.5" />} title="Site health (checked live)">
                {view.sites.length === 0 ? <div className="text-xs text-white/30">No site check in this report.</div> : (
                  <ul className="space-y-1.5">
                    {view.sites.map((s) => {
                      const issues = Object.values(s.issue_counts || {}).reduce((a, b) => a + b, 0);
                      return (
                        <li key={s.id} className="text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-white/80">{s.name}</span>
                            <span className={s.broken > 0 ? "text-rose-300" : "text-emerald-300"}>{s.broken > 0 ? `${s.broken} broken` : "0 broken"}</span>
                          </div>
                          <div className="text-[10px] text-white/40">
                            {s.pages_checked} pages checked · {issues} fixable notes{typeof s.speed_mobile === "number" ? ` · phone speed ${s.speed_mobile}/100` : ""}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Section>

              <Section icon={<FileText className="h-3.5 w-3.5" />} title="Blog drafts ready">
                {view.blogs.length === 0 ? <div className="text-xs text-white/30">None in this report.</div> : (
                  <ul className="space-y-1.5">
                    {view.blogs.map((b, i) => <li key={i} className="text-xs text-white/80"><SiteTag site={b.site} />{b.title}</li>)}
                  </ul>
                )}
              </Section>
            </div>

            {(data.unverified || []).length > 0 && (
              <Section icon={<HelpCircle className="h-3.5 w-3.5" />} title="Could not verify yet">
                <ul className="list-disc space-y-1 pl-4 text-[11px] text-white/55">
                  {(data.unverified || []).map((u, i) => <li key={i}>{u}</li>)}
                </ul>
              </Section>
            )}

            {run.report_md && (
              <div>
                <button
                  onClick={() => setShowReport((v) => !v)}
                  className="flex items-center gap-1 text-[11px] text-white/50 hover:text-white/80"
                  aria-expanded={showReport}
                >
                  <ChevronDown className={`h-3.5 w-3.5 transition ${showReport ? "rotate-180" : ""}`} />
                  {showReport ? "Hide full report" : "Read the full report"}
                </button>
                {showReport && (
                  <pre className="mt-2 max-h-[480px] overflow-auto whitespace-pre-wrap rounded-xl border border-white/5 bg-black/30 p-3 font-sans text-[12px] leading-relaxed text-white/75">{run.report_md}</pre>
                )}
              </div>
            )}
          </div>
        )}

        {/* Message box: a watcher on the owner's Mac starts the agent on new messages; it answers in the panel. */}
        <div className="mt-4 border-t border-white/5 pt-3">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/50">Message the agent</div>
          <div className="flex gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send(); }}
              maxLength={4000}
              rows={2}
              placeholder="Ask a question, give it a priority, or publish items (e.g. “Go live #1 and #3. Focus on Boca Raton offices.”)"
              aria-label="Message to the Marketing Agent"
              className="min-h-[44px] flex-1 resize-y rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/30 focus:border-pink-300/50 focus:outline-none"
            />
            <button
              onClick={() => void send()}
              disabled={!draft.trim() || sending || !token}
              className="flex h-11 items-center gap-1.5 self-end rounded-xl px-3 text-xs font-semibold text-white transition disabled:opacity-40"
              style={{ background: `linear-gradient(180deg, ${ACCENT}, #db2777)` }}
            >
              <Send className="h-3.5 w-3.5" /> {sending ? "Sending…" : "Send"}
            </button>
          </div>
          <div className="mt-1 text-[10px] text-white/30">The agent starts on new messages within about a minute and replies here and on your phone (your Mac needs to be on). Publishing a change takes about 5–15 minutes.</div>

          {messages.length > 0 && (
            <ul className="mt-3 max-h-[320px] space-y-2 overflow-y-auto pr-1">
              {messages.map((m) => (
                <li key={m.id} className="rounded-xl border border-white/5 bg-white/[0.02] p-2.5 text-xs">
                  <div className="text-white/85">{m.body}</div>
                  <div className="mt-1 text-[10px] text-white/35">You · {when(m.created_at)}</div>
                  {m.status === "answered" && m.reply ? (
                    <div className="mt-2 rounded-lg p-2" style={{ background: `${ACCENT}12`, boxShadow: `inset 2px 0 0 ${ACCENT}` }}>
                      <div className="flex items-center gap-1 text-[10px] font-semibold" style={{ color: ACCENT }}><CheckCircle2 className="h-3 w-3" /> Agent replied {m.replied_at ? `· ${when(m.replied_at)}` : ""}</div>
                      <div className="mt-1 whitespace-pre-wrap text-white/80">{m.reply}</div>
                    </div>
                  ) : (
                    <div className="mt-1.5 flex items-center gap-1 text-[10px] text-amber-300/80"><Clock className="h-3 w-3" /> The agent is working on it</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}
