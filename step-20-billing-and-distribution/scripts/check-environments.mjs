// Is anything shared between development and production? It evaluates cloudflare.config.ts the way cf does, once for each
// mode, and looks at every name, ID and address. CI runs it on every push.
//   node scripts/check-environments.mjs                 nothing is shared, and a wrong mode is refused
//   node scripts/check-environments.mjs --ready    also: every ID of production is filled in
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
const [production, development] = await Promise.all(["production", "development"].map(evaluate));
const [ofProduction, ofDevelopment] = [production, development].map(resources);
if (ofProduction.size < 15) problems.push(`only ${ofProduction.size} names were found, so this check no longer reads the configuration`);
const taken = new Map([...ofProduction].map(([label, value]) => [value, label]));
for (const [label, value] of ofDevelopment) if (!empty(value) && taken.has(value)) problems.push(`development and production share ${label} (${taken.get(value)}): ${value}`);
// A name of an earlier step would take that step's messages: a queue has one consumer.
const step = `learn-mcp-step-${/^learn-mcp-step-(\d+)$/.exec(production.name)?.[1]}`;
for (const [label, value] of ofProduction) if (/step-\d+/.test(value) && !value.includes(step)) problems.push(`${label} belongs to another step: ${value}`);
for (const wrong of ["prod", "Production", "staging"]) {
  await evaluate(wrong).then(() => problems.push(`the mode "${wrong}" was accepted`), () => {});
}
if (process.argv.includes("--ready")) {
  for (const [label, value] of ofProduction) if (empty(value)) problems.push(`${label} has no ID yet. SETUP.md creates it`);
}

for (const problem of problems) console.error(`FAIL  ${problem}`);
if (problems.length) process.exitCode = 1;
else console.log(`ok    ${ofProduction.size} names, IDs and addresses: nothing is shared.`);
