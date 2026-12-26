// Is anything shared between staging and production? It evaluates cloudflare.config.ts the way cf does, once for each
// mode, and looks at every name, ID and address. CI runs it on every push.
//   node scripts/check-environments.mjs                 nothing is shared, and a wrong mode is refused
//   node scripts/check-environments.mjs --ready staging      also: every ID of staging is filled in
import config from "../cloudflare.config.ts";

const evaluate = async (mode) => (typeof config === "function" ? await config({ mode }) : config).worker;

// Everything in the configuration that names a thing outside the code.
function resources(worker) {
  const found = new Map([["Worker", worker.name], ["address", worker.env.BETTER_AUTH_URL.value ?? worker.env.BETTER_AUTH_URL]]);
  const add = (label, value) => typeof value === "string" && found.set(label, value);
  for (const [name, binding] of Object.entries(worker.env)) {
    for (const key of ["id", "name", "worker"]) add(`${name}.${key}`, binding?.[key]);
  }
  worker.triggers.forEach((trigger, i) => {
    add(`trigger ${i}.name`, trigger.name);
    add(`trigger ${i}.deadLetterQueue`, trigger.deadLetterQueue);
  });
  add("workflow", worker.exports.SalesReport.name);
  return found;
}
const empty = (value) => /^[0-]+$/.test(value);

const problems = [];
const [staging, production, development] = await Promise.all(["staging", "production", "development"].map(evaluate));
const [ofStaging, ofProduction, ofDevelopment] = [staging, production, development].map(resources);
if (ofStaging.size < 15) problems.push(`only ${ofStaging.size} names were found, so this check no longer reads the configuration`);
for (const [a, b, who] of [[ofStaging, ofProduction, "staging and production"], [ofDevelopment, ofProduction, "development and production"], [ofDevelopment, ofStaging, "development and staging"]]) {
  const taken = new Map([...b].map(([label, value]) => [value, label]));
  for (const [label, value] of a) if (!empty(value) && taken.has(value)) problems.push(`${who} share ${label} (${taken.get(value)}): ${value}`);
}
for (const wrong of ["prod", "Production", "stage"]) {
  await evaluate(wrong).then(() => problems.push(`the mode "${wrong}" was accepted`), () => {});
}
// The free plan allows 5 clocks in an account.
if (staging.triggers.some((t) => t.schedule)) problems.push("staging has an hourly check. Only production may have one (plan.md, section 2)");

const at = process.argv.indexOf("--ready");
if (at !== -1) {
  const wanted = { staging: ofStaging, production: ofProduction }[process.argv[at + 1]];
  if (!wanted) throw new Error("Usage: --ready staging|production");
  for (const [label, value] of wanted) if (empty(value)) problems.push(`${label} has no ID yet. SETUP.md creates it`);
}

for (const problem of problems) console.error(`FAIL  ${problem}`);
if (problems.length) process.exitCode = 1;
else console.log(`ok    ${ofStaging.size} names, IDs and addresses: nothing is shared between the environments.`);
