import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const load = (path, req = () => ({})) => {
  const js = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function("exports", "require", js)(exports, req);
  return exports;
};
const bots = load("lib/bot-filter.ts");
const { runQuoteAlerts } = load("lib/quote-alerts.ts", () => bots);

const NOW = Date.parse("2026-12-29T17:00:00Z");
const at = (min) => new Date(NOW - min * 60000).toISOString();
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
const SITE = "myaffordablehealthquotes";

// Minimal stand-in for the two databases: filters reads, enforces unique keys.
function fake(tables, broken = []) {
  return { tables, from(name) {
    let rows = tables[name] ||= [];
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (c, v) => { rows = rows.filter((r) => r[c] === v); return q; },
      gte: (c, v) => { rows = rows.filter((r) => r[c] >= v); return q; },
      upsert: (row, { onConflict }) => {
        if (tables[name].some((r) => r[onConflict] === row[onConflict])) rows = [];
        else { tables[name].push(row); rows = [row]; }
        return q;
      },
      then: (ok, no) => Promise.resolve(broken.includes(name) ? { error: { message: "down" } } : { data: rows, error: null }).then(ok, no),
    };
    return q;
  } };
}
async function run(siteTables, dbTables = {}, times = 1, broken = []) {
  const db = fake(dbTables), texts = [];
  let result;
  for (let i = 0; i < times; i++) result = await runQuoteAlerts(fake(siteTables, broken), db, async (t) => { texts.push(t); }, NOW);
  return { alerts: db.tables.command_notifications || [], texts, result, db: db.tables };
}
const visit = (o) => ({ site: SITE, session_id: "mahq_a", created_at: at(1), page: "/", city: "Dallas", state: "TX", device_type: "Mobile", ref_detail: "Google Search", user_agent: UA, ...o });
const partial = (o) => ({ site: SITE, session_id: "mahq_a", created_at: at(1), zip: "75201", ref_source: "google", completed: false, user_agent: UA, ...o });
const lead = (o) => ({ site: SITE, id: 7, created_at: at(1), first_name: "Test", last_name: "Person", phone: "2145550100", email: "t@example.com", ...o });

test("a visit alerts and texts once, however many pages or runs", async () => {
  const r = await run({ visitors: [visit(), visit({ page: "/hsa-vs-fsa/" })] }, {}, 3);
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].kind, "visit");
  assert.equal(r.texts.length, 1);
  assert.match(r.texts[0], /Dallas, TX on mobile, from Google Search, on \//);
});
test("several visitors share one text; bots, admin, old visits and other sites are ignored", async () => {
  const r = await run({ visitors: [visit(), visit({ session_id: "mahq_b" }), visit({ session_id: "c", user_agent: "Googlebot/2.1 Mozilla/5.0" }),
    visit({ session_id: "d", page: "/admin/" }), visit({ session_id: "e", created_at: at(20) }), visit({ session_id: "f", site: "trustedquotes" })] });
  assert.equal(r.alerts.length, 2);
  assert.equal(r.texts.length, 1);
});
test("form start alerts; no second text if the site already sent one", async () => {
  assert.equal((await run({ partial_leads: [partial()] }, {}, 2)).texts.length, 1);
  const r = await run({ partial_leads: [partial()] }, { sms_throttle: [{ key: "form_start:mahq_a" }] });
  assert.equal(r.alerts.length, 1);
  assert.equal(r.texts.length, 0);
});
test("a fresh lead alerts without taking notify-sms's key, so CRM forwarding still runs", async () => {
  const r = await run({ leads: [lead()] }, {}, 2);
  assert.equal(r.alerts.length, 1);
  assert.equal(r.texts.length, 0);
  assert.equal(r.db.sms_throttle, undefined);
});
test("backup lead text only when the normal one never went out", async () => {
  assert.equal((await run({ leads: [lead({ created_at: at(5) })] }, {}, 2)).texts.length, 1);
  assert.equal((await run({ leads: [lead({ created_at: at(5) })] }, { sms_throttle: [{ key: "lead:2145550100" }] })).texts.length, 0);
  assert.equal((await run({ leads: [lead({ created_at: at(90) })] })).texts.length, 0);
});
test("one broken table does not silence the rest", async () => {
  const r = await run({ visitors: [visit()], leads: [lead()] }, {}, 1, ["visitors"]);
  assert.deepEqual(r.result.failed, ["visits"]);
  assert.equal(r.alerts.length, 1);
});
