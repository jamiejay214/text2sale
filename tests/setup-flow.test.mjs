import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
const req = createRequire(import.meta.url);
const js = (f) => ts.transpileModule(readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
req.extensions['.ts'] = (mod, path) => mod._compile(js(path), path);
const S = req('../lib/setup-flow.ts');
const { INDUSTRY_CHOICES, industryChoice, registrationVertical, TELNYX_VERTICALS } = req('../lib/industries.ts');

const full = { businessName: 'Pat Lee', businessType: 'sole_proprietor', ein: '12-3456789', businessAddress: '1 Main St', businessCity: 'Miami', businessState: 'FL', businessZip: '33101', contactPhone: '3055550100', contactEmail: 'a@example.org', industry: 'health_insurance', domainRequest: { domain: 'patlee.com', price: 16 } };
const trial = (over = {}) => ({ email: 'a@example.org', phone: '3055550100', role: 'user', plan: { key: 'text' }, subscription_status: 'trialing', messaging_status: 'NOT_STARTED', wallet_balance: 0, owned_numbers: [], a2p_registration: null, ...over });
const drafted = (d) => trial({ a2p_registration: { status: 'not_started', setupDraft: d } });

test('setup resumes at the first unfinished screen', () => {
  assert.equal(S.nextSetupStep(trial()), 'industry');
  assert.equal(S.nextSetupStep(drafted({ industry: 'health_insurance' })), 'business');
  const { domainRequest, businessZip, ...some } = full;
  assert.equal(S.nextSetupStep(drafted(some)), 'contact');
  assert.equal(S.nextSetupStep(drafted({ ...some, businessZip })), 'website');
  assert.equal(S.nextSetupStep(drafted(full)), 'website', 'nothing was submitted yet');
});

test('after submitting, funds are asked for only when the wallet is short', () => {
  const sent = (over) => trial({ messaging_status: 'BUSINESS_SUBMITTED', a2p_registration: { ...full }, ...over });
  assert.equal(S.nextSetupStep(sent()), 'funds');
  assert.equal(S.nextSetupStep(sent({ wallet_balance: '17.49' })), 'funds');
  assert.equal(S.nextSetupStep(sent({ wallet_balance: '17.50' })), 'done');
  assert.equal(S.setupUnfinished(sent({ custom_domain: 'patlee.com' })), false, 'the website is already bought');
});

test('dialer customers skip the texting screens', () => {
  const dialer = trial({ plan: { key: 'dialer' } });
  assert.deepEqual([...S.setupSteps(dialer)], ['industry', 'funds', 'done']);
  assert.equal(S.nextSetupStep({ ...dialer, industry: 'solar' }), 'funds');
  assert.equal(S.setupUnfinished({ ...dialer, wallet_balance: 5 }), false);
});

test('setup does not open by itself for comped, managed or staff accounts, or live ones', () => {
  assert.equal(S.setupUnfinished(trial()), true);
  for (const over of [{ free_subscription: true }, { manager_id: 'm' }, { role: 'manager' }, { role: 'admin' }, { messaging_status: 'ACTIVE' }])
    assert.equal(S.setupUnfinished(trial(over)), false, JSON.stringify(over));
});

test('nobody is an LLC by default, and sole proprietors are accepted', () => {
  const blank = S.initialBusinessForm(trial());
  assert.equal(blank.businessType, '');
  assert.match(S.detailStepProblem('business', { ...blank, ...full, businessType: '' }), /business type/);
  assert.equal(S.businessFormProblem({ ...blank, ...full }), null);
});

test('drafts keep only known fields', () => {
  const d = S.cleanSetupDraft({ ...full, businessType: 'king', industry: 'nope', status: 'completed', businessName: 'x'.repeat(500), domainRequest: { domain: 'a.com', price: -1 } });
  assert.equal(d.businessName.length, 100);
  for (const key of ['businessType', 'industry', 'status', 'domainRequest']) assert.equal(key in d, false, key);
});

test('every industry choice registers, health insurance is offered, and old saved values still show', () => {
  const ids = INDUSTRY_CHOICES.flatMap((g) => g.options.map((o) => o.id));
  assert.ok(ids.includes('health_insurance'));
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(registrationVertical(id), id);
  for (const id of Object.keys(TELNYX_VERTICALS)) assert.ok(industryChoice(id), id);
});

function route(profile, updated = [{ id: 'u' }]) {
  const seen = { updates: [], filters: [] };
  const db = { from: () => ({
    select: () => ({ eq: () => ({ single: async () => ({ data: profile }) }) }),
    update: (v) => { seen.updates.push(v); const q = { eq: (...a) => { seen.filters.push(a); return q; }, or: (f) => { seen.filters.push(f); return q; }, select: async () => ({ data: updated, error: null }) }; return q; },
  }) };
  const exports = {};
  vm.runInNewContext(js('app/api/onboarding/setup/route.ts'), { exports, console, Date, require: (n) =>
    n === 'next/server' ? { NextResponse: { json: (body, init) => ({ body, status: init?.status || 200 }) } }
    : n.includes('auth-guard') ? { authenticate: async () => ({ ok: true, user: { id: 'u' } }) }
    : n.includes('messaging-driver') ? { createServiceClient: () => db } : S });
  return { seen, post: (draft) => exports.POST({ json: async () => ({ draft }) }) };
}

test('saving a draft keeps the rest of the registration and never overwrites a submitted one', async () => {
  const open = route({ messaging_status: 'NOT_STARTED', a2p_registration: { siteConfig: { headline: 'Hi' } } });
  assert.equal((await open.post(full)).body.saved, true);
  const [update] = open.seen.updates;
  assert.equal(update.industry, 'health_insurance');
  assert.equal(update.a2p_registration.siteConfig.headline, 'Hi');
  assert.equal(update.a2p_registration.status, 'not_started');
  assert.equal(update.a2p_registration.setupDraft.ein, '12-3456789');
  assert.equal('messaging_status' in update, false);
  assert.ok(open.seen.filters.some((f) => String(f).includes('messaging_status.eq.NOT_STARTED')));

  const sent = route({ messaging_status: 'BUSINESS_SUBMITTED', a2p_registration: full });
  assert.equal((await sent.post(full)).body.saved, false);
  assert.equal(sent.seen.updates.length, 0);
});
