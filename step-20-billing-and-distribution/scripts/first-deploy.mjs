// The first deploy of an environment. A new Worker needs its secrets together with its code, so this makes two random
// ones, deploys, and deletes the file they were in. They are never shown.
//   node scripts/first-deploy.mjs production
// Later deploys keep the secrets: npm run deploy.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { namesOf } from "../src/environments.ts";

const environment = process.argv[2];
if (environment !== "production") throw new Error("Usage: node scripts/first-deploy.mjs production");
const { url } = namesOf(environment);
// New secrets on a live server would sign everybody out.
const live = await fetch(`${url}/version`).then((r) => r.ok, () => false);
if (live) throw new Error(`${url} is live already. Use npm run deploy.`);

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
  fs.writeFileSync(SECRETS, `BETTER_AUTH_SECRET=${secret()}\nCONFIRM_SECRET=${secret()}\n`, { mode: 0o600 });
  node(cf, "deploy", "--prebuilt", "--mode", environment, "--secrets-file", SECRETS);
} finally {
  fs.rmSync(SECRETS, { force: true });
}
console.log(`\nNext: node scripts/smoke.mjs ${environment}`);
