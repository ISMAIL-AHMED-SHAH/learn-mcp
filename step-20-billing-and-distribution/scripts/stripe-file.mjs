// The two Stripe secrets on this computer, in a git-ignored file. The server never reads it.
//   STRIPE_SECRET_KEY       a TEST key, which you paste yourself
//   STRIPE_WEBHOOK_SECRET   written by scripts/stripe-setup.mjs
import fs from "node:fs";

export const STRIPE_FILE = ".dev.vars.stripe";

export function readStripeFile() {
  if (!fs.existsSync(STRIPE_FILE)) throw new Error(`${STRIPE_FILE} is missing. SETUP.md, section 2, says how to make it.`);
  const lines = fs.readFileSync(STRIPE_FILE, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l));
  const values = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
  // The same rule as in src/stripe.ts. The key is never shown, also not when it is wrong.
  if (!/^(sk|rk|rkcs)_test_/.test(values.STRIPE_SECRET_KEY ?? "")) {
    throw new Error(`STRIPE_SECRET_KEY in ${STRIPE_FILE} is not a test key. It must start with sk_test_. A live key is never used here.`);
  }
  return values;
}

export function saveWebhookSecret(secret) {
  const kept = fs.readFileSync(STRIPE_FILE, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l && !l.startsWith("STRIPE_WEBHOOK_SECRET="));
  fs.writeFileSync(STRIPE_FILE, [...kept, `STRIPE_WEBHOOK_SECRET=${secret}`, ""].join("\n"), { mode: 0o600 });
}
