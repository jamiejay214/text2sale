// The dashboard calls /api/normalize-subscription on every load. It must not
// change what a customer bought or drop their trial and end dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const load = (file, modules = {}) => {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { exports, require: (n) => modules[n] ?? {}, process: { env: { STRIPE_SECRET_KEY: 'test' } } });
  return exports;
};
const sms = load('lib/sms-pricing.ts');
const plans = load('lib/plans.ts', { './sms-pricing': sms, './call-pricing': load('lib/call-pricing.ts') });
const packages = load('lib/packages.ts', { './sms-pricing': sms, './plans': plans });

const DAY = 86400;
const now = Math.floor(Date.now() / 1000);
const iso = (s) => new Date(s * 1000).toISOString();
const CENTS = { text: 3999, dialer: 8999, complete: 11999 };

function subscription(key, over = {}) {
  return {
    id: 'sub_1', status: 'active', metadata: { package: key }, trial_end: null, cancel_at: null, cancel_at_period_end: false,
    items: { data: [{ id: 'si_1', current_period_end: now + 20 * DAY, price: { unit_amount: CENTS[key], metadata: { text2sale_plan: key } } }] },
    ...over,
  };
}

async function run({ profile, sub, planAfterStripe }) {
  const row = { stripe_subscription_id: sub ? 'sub_1' : null, free_subscription: false, ...profile };
  const stripeUpdates = [];
  const writes = [];
  const db = { from: () => ({
    select: () => ({ eq: () => ({ single: async () => ({ data: { ...row } }) }) }),
    update: (u) => ({ eq: async () => { writes.push(u); Object.assign(row, u); return {}; } }),
  }) };
  class Stripe {
    subscriptions = {
      retrieve: async () => { if (planAfterStripe) row.plan = planAfterStripe; return sub; },
      update: async (_id, u) => { stripeUpdates.push(u); },
    };
  }
  const api = load('app/api/normalize-subscription/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
    stripe: { __esModule: true, default: Stripe },
    '@supabase/supabase-js': { createClient: () => db },
    '@/lib/auth-guard': { authenticate: async () => ({ ok: true, user: { id: 'u1' } }) },
    '@/lib/packages': packages,
    '@/lib/stripe-plans': { ensureMonthlyPrice: async (_s, cents) => ({ id: `price_${cents}` }) },
  });
  const res = await api.POST({});
  return { res, plan: row.plan, stripeUpdates, writes };
}

for (const key of ['text', 'dialer', 'complete']) {
  test(`a paying ${key} customer keeps their plan and Stripe price`, async () => {
    const before = packages.planShape(key);
    const r = await run({ profile: { plan: before }, sub: subscription(key) });
    assert.equal(r.plan.key, key);
    assert.equal(r.plan.price, plans.PLANS[key].price);
    assert.equal(r.stripeUpdates.length, 0);
    assert.equal(r.res.body.changed, false);
    assert.ok(r.writes.every((w) => !('plan' in w)), 'an unchanged plan is not rewritten');
  });

  test(`a ${key} account already reset to Text gets its plan back`, async () => {
    const r = await run({ profile: { plan: packages.planShape('text') }, sub: subscription(key) });
    assert.equal(r.plan.key, key);
    assert.equal(r.stripeUpdates.length, 0);
    assert.equal(r.res.body.changed, key !== 'text');
  });
}

test('a trial keeps its end date, and a lost one is restored', async () => {
  const sub = subscription('text', { status: 'trialing', trial_end: now + 5 * DAY });
  const lost = await run({ profile: { plan: packages.planShape('text') }, sub });
  assert.equal(lost.plan.trialEndsAt, iso(sub.trial_end));
  assert.equal(lost.plan.trialCancels, false);
  assert.equal(lost.res.body.changed, true);
  const kept = await run({ profile: { plan: lost.plan }, sub });
  assert.equal(kept.plan.trialEndsAt, iso(sub.trial_end));
  assert.equal(kept.res.body.changed, false);
});

test('a plan set to cancel keeps its last day; a paid plan has no trial date', async () => {
  const sub = subscription('dialer', { cancel_at_period_end: true });
  const r = await run({ profile: { plan: { ...packages.planShape('dialer'), trialEndsAt: iso(now - DAY) } }, sub });
  assert.equal(r.plan.endsAt, iso(now + 20 * DAY));
  assert.equal(r.plan.trialEndsAt, null);
});

test('a booked downgrade keeps the current plan until its date', async () => {
  const booked = { ...packages.planShape('complete'), pendingKey: 'text', pendingAt: iso(now + 10 * DAY) };
  const r = await run({ profile: { plan: booked }, sub: subscription('text') });
  assert.equal(r.plan.key, 'complete');
  assert.equal(r.plan.pendingKey, 'text');
  assert.equal(r.plan.pendingAt, booked.pendingAt);
});

test('a downgrade booked while Stripe is answering is not lost', async () => {
  const booked = { ...packages.planShape('complete'), pendingKey: 'text', pendingAt: iso(now + 10 * DAY) };
  const r = await run({ profile: { plan: packages.planShape('complete') }, planAfterStripe: booked, sub: subscription('complete') });
  assert.equal(r.plan.key, 'complete');
  assert.equal(r.plan.pendingKey, 'text');
});

test('the retired $119.99 AI price still moves to the Text price', async () => {
  for (const metadata of [{ package: 'ai' }, {}]) {
    const sub = subscription('complete', { metadata });
    sub.items.data[0].price.metadata = {};
    const r = await run({ profile: { plan: { name: 'AI', price: 119.99, messageCost: 0.012 } }, sub });
    assert.equal(r.stripeUpdates.length, 1);
    assert.equal(r.stripeUpdates[0].items[0].price, 'price_3999');
    assert.equal(r.plan.key, 'text');
  }
});

test('a comped account keeps the plan it was given', async () => {
  const r = await run({ profile: { free_subscription: true, plan: packages.planShape('complete') } });
  assert.equal(r.plan.key, 'complete');
  assert.equal(r.res.body.changed, false);
});

test('the approved volume SMS rate is kept', async () => {
  const r = await run({ profile: { plan: packages.planShape('dialer', 0.0135) }, sub: subscription('dialer') });
  assert.equal(r.plan.messageCost, 0.0135);
});
