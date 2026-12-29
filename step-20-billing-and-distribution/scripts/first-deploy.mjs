// The first deploy of an environment. A new Worker needs its secrets together with its code, so this makes two random
// ones, deploys, and deletes the file they were in. They are never shown.
//   node scripts/first-deploy.mjs production
// It adds the two Stripe secrets that scripts/stripe-setup.mjs left in .dev.vars.stripe. With --without-stripe the server
// starts without payment: the limits work, and nobody can buy a plan until the two secrets are set (SETUP.md).
// Later deploys keep the secrets: npm run deploy.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { namesOf } from "../src/environments.ts";
import { readStripeFile, STRIPE_FILE } from "./stripe-file.mjs";

const [environment, flag] = process.argv.slice(2);
if (environment !== "production" || (flag && flag !== "--without-stripe")) throw new Error("Usage: node scripts/first-deploy.mjs production [--without-stripe]");
const { url } = namesOf(environment);
// New secrets on a live server would sign everybody out.
const live = await fetch(`${url}/version`).then((r) => r.ok, () => false);
if (live) throw new Error(`${url} is live already. Use npm run deploy.`);

const stripe = flag ? { STRIPE_SECRET_KEY: "not-set", STRIPE_WEBHOOK_SECRET: "not-set" } : readStripeFile();
for (const name of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]) {
  if (!stripe[name]) throw new Error(`${STRIPE_FILE} has no ${name}. Run: node scripts/stripe-setup.mjs ${environment} --create`);
}

const node = (...args) => {
  const r = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`${args[0]} failed, so nothing more was done.`);
};
const cf = "node_modules/cf/bin/cf";
const SECRETS = ".dev.vars.deploy"; // git-ignored, like every .dev.vars.* file
node("scripts/check-environments.mjs", "--ready");
node("scripts/build-widgets.mjs");
node(cf, "build", "--mode", environment);
try {
  const secret = () => randomBytes(32).toString("hex");
  fs.writeFileSync(SECRETS, `BETTER_AUTH_SECRET=${secret()}\nCONFIRM_SECRET=${secret()}\nSTRIPE_SECRET_KEY=${stripe.STRIPE_SECRET_KEY}\nSTRIPE_WEBHOOK_SECRET=${stripe.STRIPE_WEBHOOK_SECRET}\n`, { mode: 0o600 });
  node(cf, "deploy", "--prebuilt", "--mode", environment, "--secrets-file", SECRETS);
} finally {
  fs.rmSync(SECRETS, { force: true });
}
console.log(`\nNext: node scripts/smoke.mjs ${environment}`);
