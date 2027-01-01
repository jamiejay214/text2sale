import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
const hooks = registerHooks({resolve(specifier, context, next) {
  return next(specifier.startsWith("./") && !specifier.endsWith(".ts") ? specifier + ".ts" : specifier, context);
}});
const {reminderStep, HOUR} = await import("../lib/setup-reminder.ts");
const {setupReminderEmail} = await import("../lib/customer-emails.ts");
hooks.deregister();
const now = Date.now();
const paid = now - 2 * HOUR;
const draft = {industry:"other",businessName:"Example",businessType:"llc",ein:"123456789",businessAddress:"100 Main St",businessCity:"Miami",businessState:"FL",businessZip:"33101",contactPhone:"3055550100",contactEmail:"test@example.com"};
const p = {role:"user",plan:{key:"text"},subscription_status:"active",stripe_subscription_id:"sub_test",stripe_customer_id:"cus_test",messaging_status:"NOT_STARTED",a2p_registration:{status:"not_started",setupDraft:draft}};
test("Resume the actual missing step",()=>{
  assert.equal(reminderStep(p,paid,now),"website");
  assert.equal(reminderStep({...p,a2p_registration:{}},paid,now),"details");
  const funds = {...p,messaging_status:"AWAITING_PAYMENT",a2p_registration:{awaiting:"domain",domainRequest:{price:15}}};
  assert.equal(reminderStep(funds,paid,now),"funds");
  assert.equal(reminderStep({...funds,wallet_balance:50},paid,now),null);
});
test("Avoid recent activity, old payments and ineligible accounts",()=>{
  for (const time of [now, now-HOUR+1, now-8*24*HOUR, NaN]) assert.equal(reminderStep(p,time,now),null);
  for(const patch of [{paused:true},{free_subscription:true},{manager_id:"team"},{subscription_status:"trialing"},{subscription_status:"canceling"},{plan:{key:"dialer"}},{messaging_status:"ACTIVE"},{messaging_status:"BUSINESS_SUBMITTED"},{a2p_registration:{brandRegistrationSid:"brand"}},{a2p_registration:{setupDraft:{savedAt:new Date(now).toISOString()}}}]) assert.equal(reminderStep({...p,...patch},paid,now),null);
});
test("Include the resume link in HTML and plain text",()=>{
  for(const stage of ["details","website","funds"]) {
    const m=setupReminderEmail(stage);
    for(const body of [m.text,m.html]) assert.ok(body.includes("https://text2sale.com/dashboard?setup=1"));
  }
});
