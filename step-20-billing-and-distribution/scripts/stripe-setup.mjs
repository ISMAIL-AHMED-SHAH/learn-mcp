// Creates in Stripe's TEST mode what the server needs: a product and a price for each paid plan (from src/plans.ts), the
// settings of the customer portal, and the webhook address. You run it, with your test key in .dev.vars.stripe:
//   node scripts/stripe-setup.mjs production            only shows the account and what is missing
//   node scripts/stripe-setup.mjs production --create   creates it
// Run it again after a failure: what exists already is used. It deletes nothing, and it shows no secret.
import Stripe from "stripe";
import { namesOf } from "../src/environments.ts";
import { PAID_PLANS, PLANS, priceKey } from "../src/plans.ts";
import { readStripeFile, saveWebhookSecret, STRIPE_FILE } from "./stripe-file.mjs";

const [environment, create] = process.argv.slice(2);
if (environment !== "production" || (create && create !== "--create")) throw new Error("Usage: node scripts/stripe-setup.mjs production [--create]");
const { url } = namesOf(environment);
const APP = "learn-mcp-step-20"; // src/stripe.ts finds the portal settings by this mark
// The same list as EVENT_TYPES in src/stripe.ts. test/billing/setup.spec.ts compares them.
const EVENTS = ["checkout.session.completed", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"];

const saved = readStripeFile();
const stripe = new Stripe(saved.STRIPE_SECRET_KEY, { httpClient: Stripe.createFetchHttpClient() });
let missing = 0;

async function ensure(what, find, make) {
  const there = await find();
  if (there) {
    console.log(`there     ${what}`);
    return there;
  }
  missing++;
  if (!create) {
    console.log(`missing   ${what}`);
    return null;
  }
  const made = await make();
  console.log(`created   ${what}`);
  return made;
}

const balance = await stripe.balance.retrieve(); // the smallest question that any key may ask
if (balance.livemode) throw new Error("Stripe says that this key is for live mode. Nothing was done.");
console.log("Stripe answers, in test mode.");

const prices = [];
for (const plan of PAID_PLANS) {
  const { title, usd_per_month, units } = PLANS[plan];
  const price = await ensure(`price ${priceKey(plan)}: $${usd_per_month} a month`,
    async () => (await stripe.prices.list({ lookup_keys: [priceKey(plan)], active: true, limit: 1 })).data[0],
    () => stripe.prices.create({
      currency: "usd", unit_amount: usd_per_month * 100, recurring: { interval: "month" }, lookup_key: priceKey(plan),
      product_data: { name: `Stockroom ${title}: ${units} units a month` },
    }));
  if (price && (price.unit_amount !== usd_per_month * 100 || price.currency !== "usd")) throw new Error(`The price ${priceKey(plan)} in Stripe is not the one in src/plans.ts. Ask before you change it.`);
  if (price) prices.push(price);
}

await ensure("settings of the customer portal",
  async () => (await stripe.billingPortal.configurations.list({ active: true, limit: 100 })).data.find((c) => c.metadata?.app === APP),
  () => stripe.billingPortal.configurations.create({
    metadata: { app: APP },
    business_profile: { headline: "Stockroom (test mode)" },
    features: {
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: {
        enabled: true, default_allowed_updates: ["price"], proration_behavior: "create_prorations",
        products: prices.map((p) => ({ product: typeof p.product === "string" ? p.product : p.product.id, prices: [p.id] })),
      },
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
    },
  }));

const address = `${url}/stripe/webhook`;
const endpoint = await ensure(`webhook ${address}`,
  async () => (await stripe.webhookEndpoints.list({ limit: 100 })).data.find((w) => w.url === address),
  async () => {
    const made = await stripe.webhookEndpoints.create({ url: address, enabled_events: /** @type {any} */ (EVENTS), description: APP });
    // Stripe says this secret only once.
    saveWebhookSecret(made.secret);
    return made;
  });
if (endpoint && !readStripeFile().STRIPE_WEBHOOK_SECRET) {
  throw new Error(
    `The webhook exists, but its secret is not in ${STRIPE_FILE} on this computer. In Stripe: Developers, Webhooks, this address, "Signing secret", Reveal. ` +
      `Copy it into the file yourself, as STRIPE_WEBHOOK_SECRET=..., and not into a chat.`,
  );
}

if (missing && !create) console.log("\nRun it again with --create.");
else console.log(`\nEverything is there, and both secrets are in ${STRIPE_FILE}. Next: SETUP.md, section 3.`);
