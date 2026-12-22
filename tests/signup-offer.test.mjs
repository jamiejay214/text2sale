// New-customer offer (lib/trial.ts): texting plans are paid at checkout with a
// 14-day guarantee; Dialer has a 7-day free trial.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
const req = createRequire(import.meta.url);
const src = (f) => readFileSync(f, 'utf8');
const js = (f) => ts.transpileModule(src(f), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
req.extensions['.ts'] = (mod, path) => mod._compile(js(path), path);
const T = req('../lib/trial.ts');
const { planShape, toPlanKey } = req('../lib/packages.ts');
const { messagingApprovedEmail } = req('../lib/customer-emails.ts');

/** Runs the real checkout route against a fake Stripe and returns what it was asked to create. */
async function checkout(plan, previousSubscriptions = []) {
  let created;
  class Stripe {
    constructor() {
      this.subscriptions = { list: async () => ({ data: previousSubscriptions }) };
      this.checkout = { sessions: { create: async (args) => { created = args; return { url: 'https://stripe.example' }; } } };
    }
  }
  const query = { select: () => query, eq: () => query, update: () => query, single: async () => ({ data: { stripe_customer_id: 'cus_1', subscription_status: 'inactive', plan: {} } }), maybeSingle: async () => ({ data: null, error: null }) };
  const exports = {};
  vm.runInNewContext(js('app/api/create-subscription/route.ts'), { exports, console, process: { env: { STRIPE_SECRET_KEY: 'x' } }, require: (n) =>
    n === 'next/server' ? { NextResponse: { json: (body, init) => ({ body, status: init?.status || 200 }) } }
    : n === 'stripe' ? { default: Stripe, __esModule: true }
    : n.includes('supabase-js') ? { createClient: () => ({ from: () => query }) }
    : n.includes('auth-guard') ? { authenticate: async () => ({ ok: true, user: { id: 'u', email: 'a@example.org' } }), requireSameUser: () => null }
    : n.includes('packages') ? { planShape, toPlanKey }
    : n.includes('stripe-plans') ? { ensurePlanPrice: async () => ({ id: 'price_1' }) }
    : n.includes('trial') ? T : { prepareWelcomeCode: async () => false } });
  const res = await exports.POST({ json: async () => ({ userId: 'u', userEmail: 'a@example.org', package: plan }) });
  assert.equal(res.body.success, true, res.body.error);
  return created;
}

test('texting plans are charged at checkout and carry the guarantee', async () => {
  for (const plan of ['text', 'complete']) {
    const session = await checkout(plan);
    assert.equal(session.subscription_data.trial_period_days, undefined);
    assert.equal(session.subscription_data.metadata.guarantee, '14d');
    assert.equal(session.metadata.guarantee, '14d');
    assert.match(session.custom_text.submit.message, /charged at signup.*14-day money-back guarantee/);
  }
});

test('Dialer keeps the 7-day trial and has no guarantee', async () => {
  const session = await checkout('dialer');
  assert.equal(session.subscription_data.trial_period_days, 7);
  assert.equal(session.subscription_data.metadata.guarantee, undefined);
  assert.match(session.custom_text.submit.message, /7-day free trial/);
});

test('a returning customer gets neither offer and is not promised one', async () => {
  for (const plan of ['text', 'dialer']) {
    const session = await checkout(plan, [{ id: 'sub_old' }]);
    assert.equal(session.subscription_data.trial_period_days, undefined);
    assert.equal(session.subscription_data.metadata.guarantee, undefined);
    assert.equal(session.custom_text, undefined);
  }
});

test('the 14 days start at carrier approval, only for accounts that bought with it', () => {
  const live = { plan: { guarantee: true }, messaging_status: 'ACTIVE', messaging_status_at: '2027-01-01T12:00:00Z' };
  assert.equal(T.guaranteeEndsAt(live), '2027-01-15T12:00:00.000Z');
  assert.equal(T.guaranteeEndsAt({ ...live, messaging_status: 'CAMPAIGN_PENDING' }), null);
  assert.equal(T.guaranteeEndsAt({ ...live, plan: {} }), null);
});

test('the approval email mentions the guarantee only when there is one', () => {
  assert.match(messagingApprovedEmail('Pat', 'Jan 15').text, /runs through Jan 15/);
  assert.doesNotMatch(messagingApprovedEmail('Pat').text, /guarantee/);
});

test('the webhook records the guarantee and the terms allow the refund', () => {
  assert.match(src('app/api/stripe-webhook/route.ts'), /metadata\?\.guarantee === "14d"/);
  const terms = src('lib/legal-text.ts');
  assert.match(terms, /EXCEPT AS STATED IN THE 14-DAY MONEY-BACK GUARANTEE ABOVE, ALL FEES/);
});
