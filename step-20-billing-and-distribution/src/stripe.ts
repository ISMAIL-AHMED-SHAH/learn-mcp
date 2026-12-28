// The only file that talks to Stripe and reads its two secrets (ARCHITECTURE.md, rule 12). Test mode only: a live key
// and a live event are refused here, so this class project can never move real money.
import Stripe from "stripe";
import { ToolError } from "./db";
import { PAID_PLANS, priceKey, type PaidPlan, type PlanName } from "./plans";

export type StripeEnv = { STRIPE_SECRET_KEY: string; STRIPE_WEBHOOK_SECRET: string };

// sk = secret key, rk = restricted key, rkcs = the key of a sandbox made without an account.
const TEST_KEY = /^(sk|rk|rkcs)_test_/;
export const NOT_SET_UP = "Payment is not set up on this server, so no plan can be bought right now. Nothing was charged.";

function client(env: StripeEnv): Stripe {
  const key = env.STRIPE_SECRET_KEY ?? "";
  if (!TEST_KEY.test(key)) {
    console.error(JSON.stringify({ event: "stripe_key_refused", why: key.includes("_live_") ? "live" : "missing" })); // never the key
    throw new ToolError(NOT_SET_UP);
  }
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 1, timeout: 10_000 });
}

// Stripe's messages can name customers and IDs, so only the kind of error is logged, and the user reads our words.
async function ask<T>(env: StripeEnv, what: string, work: (stripe: Stripe) => Promise<T>): Promise<T> {
  const stripe = client(env);
  try {
    return await work(stripe);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    console.error(JSON.stringify({ event: "stripe_error", what, type: error instanceof Stripe.errors.StripeError ? error.type : "unknown" }));
    throw new ToolError("Stripe did not answer as expected. Nothing was charged and the plan did not change. Try again in a minute.");
  }
}

// ---- Buying ----------------------------------------------------------------------------------

// The same company always gets the same customer: Stripe answers a repeated idempotency key with the first result.
export const createCustomer = (env: StripeEnv, orgId: string) =>
  ask(env, "create customer", async (stripe) =>
    (await stripe.customers.create({ description: `Company ${orgId}` }, { idempotencyKey: `learn-mcp-step-20-customer-${orgId}` })).id);

export const createCheckout = (env: StripeEnv, customer: string, plan: PaidPlan, backTo: string) =>
  ask(env, "create checkout", async (stripe) => {
    // An older page that is still open could be paid as well, and then the company would pay twice.
    for (const open of (await stripe.checkout.sessions.list({ customer, status: "open", limit: 100 })).data) {
      await stripe.checkout.sessions.expire(open.id);
    }
    const [price] = (await stripe.prices.list({ lookup_keys: [priceKey(plan)], active: true, limit: 1 })).data;
    if (!price) throw new ToolError(NOT_SET_UP);
    const session = await stripe.checkout.sessions.create({
      mode: "subscription", customer, line_items: [{ price: price.id, quantity: 1 }],
      success_url: `${backTo}/billing/done`, cancel_url: `${backTo}/billing/done?cancelled=1`,
    });
    if (!session.url) throw new ToolError(NOT_SET_UP);
    return { id: session.id, url: session.url };
  });

// Stripe's own page for a company that already pays: change the plan, cancel it, see the invoices.
export const createPortal = (env: StripeEnv, customer: string, backTo: string) =>
  ask(env, "create portal", async (stripe) => {
    const configuration = (await stripe.billingPortal.configurations.list({ active: true, limit: 100 })).data.find((c) => c.metadata?.app === "learn-mcp-step-20");
    return (await stripe.billingPortal.sessions.create({ customer, return_url: `${backTo}/billing/done`, configuration: configuration?.id })).url;
  });

// ---- What has been paid -----------------------------------------------------------------------

export type Paid = { plan: PlanName; status: string; ends_at: string | null };
// past_due: a payment failed and Stripe is still trying again. The company keeps its plan meanwhile.
const RUNNING = ["active", "trialing", "past_due"];

// What is true at this moment, whatever order the messages came in. The biggest plan wins, should there be two.
export const paidNow = (env: StripeEnv, customer: string): Promise<Paid> =>
  ask(env, "read subscriptions", async (stripe) => {
    const all = (await stripe.subscriptions.list({ customer, status: "all", limit: 100 })).data;
    for (const plan of [...PAID_PLANS].reverse()) {
      const mine = all.find((s) => RUNNING.includes(s.status) && s.items.data.some((i) => i.price.lookup_key === priceKey(plan)));
      if (!mine) continue;
      const end = mine.cancel_at ?? (mine.cancel_at_period_end ? Math.max(...mine.items.data.map((i) => i.current_period_end)) : null);
      return { plan, status: mine.status, ends_at: end === null ? null : new Date(end * 1000).toISOString() };
    }
    return { plan: "free", status: all[0]?.status ?? "none", ends_at: null };
  });

// ---- Messages from Stripe ----------------------------------------------------------------------

// The only events this server uses. lookFor: the ID that says which company it is about.
export const EVENT_TYPES = [
  "checkout.session.completed", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
] as const;
export type PaymentEvent = { id: string; type: string; lookFor: string | null };

const verifier = Stripe.createSubtleCryptoProvider();

// null: not signed by Stripe for this address, too old, or not from test mode. The body must be the exact text that
// arrived: the signature covers every character.
export async function readEvent(env: StripeEnv, body: string, signature: string | null): Promise<PaymentEvent | null> {
  const secret = env.STRIPE_WEBHOOK_SECRET ?? "";
  if (!secret.startsWith("whsec_") || !signature) return null;
  let event: Stripe.Event;
  try {
    event = await client(env).webhooks.constructEventAsync(body, signature, secret, undefined, verifier);
  } catch {
    return null;
  }
  if (event.livemode) return null;
  switch (event.type) {
    case "checkout.session.completed":
      return { id: event.id, type: event.type, lookFor: event.data.object.id };
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const { customer } = event.data.object;
      return { id: event.id, type: event.type, lookFor: typeof customer === "string" ? customer : customer.id };
    }
    default:
      return { id: event.id, type: event.type, lookFor: null };
  }
}
