// Creates what one environment owns in Cloudflare, with the names from src/environments.ts, and writes the IDs into
// cloudflare.config.ts. You run it, signed in to the right account:
//   node scripts/create-resources.mjs staging            only shows the account and what is missing
//   node scripts/create-resources.mjs staging --create   creates it
// Run it again after a failure: what exists already is used, never replaced. It deletes nothing in Cloudflare.
// First: node scripts/set-app-password.mjs --staging   (it makes hyperdrive.json, which holds the database password).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { namesOf } from "../src/environments.ts";

const CONFIG = "cloudflare.config.ts";
const REQUEST = "hyperdrive.json";
const [environment, create] = process.argv.slice(2);
if (!["staging", "production"].includes(environment) || (create && create !== "--create")) throw new Error("Usage: node scripts/create-resources.mjs staging|production [--create]");
const names = namesOf(environment);

// cf's own file, started with node: no shell, so nothing can go wrong with the quotes.
function cf(...command) {
  const r = spawnSync(process.execPath, ["node_modules/cf/bin/cf", ...command], { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"], maxBuffer: 32 * 1024 * 1024 });
  // Never the whole command: the one for Hyperdrive holds the database password.
  if (r.status !== 0) throw new Error(`cf ${command.slice(0, 3).join(" ")} failed. Nothing after it was done. Fix it and run this again.`);
  return r.stdout;
}
const answer = (...command) => JSON.parse(cf(...command));
const items = (value) => (Array.isArray(value) ? value : (value?.items ?? value?.result ?? value?.queues ?? []));

// The lines of this environment in cloudflare.config.ts. Zeros mean: not created yet.
function idIn(field) {
  const source = fs.readFileSync(CONFIG, "utf8");
  const found = new RegExp(`(\\n  ${environment}: \\{[^}]*?${field}: )("[^"]*"|NO_ID)`).exec(source);
  if (!found) throw new Error(`${CONFIG} has no line ${field} for ${environment}`);
  const old = found[2].replaceAll('"', "");
  return {
    empty: old === "NO_ID" || /^[0-]+$/.test(old),
    write: (id) => fs.writeFileSync(CONFIG, source.slice(0, found.index) + found[1] + JSON.stringify(id) + source.slice(found.index + found[0].length)),
  };
}

const idOf = (made) => {
  const id = made?.uuid ?? made?.id ?? made?.result?.uuid ?? made?.result?.id;
  if (typeof id !== "string") throw new Error("cf did not answer with an ID. Did its output change?");
  return id;
};

const stores = [
  { field: "signInDatabase", what: "D1 database", name: names.signInDatabase, list: ["d1", "list", "--name", names.signInDatabase], make: () => ["d1", "create", "--name", names.signInDatabase] },
  { field: "settingsCache", what: "KV namespace", name: names.settingsCache, list: ["kv", "namespaces", "list", "--per-page", "100"], make: () => ["kv", "namespaces", "create", "--title", names.settingsCache] },
  { field: "hyperdrive", what: "Hyperdrive", name: names.hyperdrive, list: ["hyperdrive", "list"], make: () => {
    if (!fs.existsSync(REQUEST)) throw new Error(`${REQUEST} is missing. Run: node scripts/set-app-password.mjs --${environment}`);
    const body = fs.readFileSync(REQUEST, "utf8");
    // The file of the other environment would connect this one to the wrong database.
    if (JSON.parse(body).name !== names.hyperdrive) throw new Error(`${REQUEST} was made for ${JSON.parse(body).name}, not for ${names.hyperdrive}`);
    return ["hyperdrive", "create", "--body", body];
  } },
];

console.log(cf("auth", "whoami", "--no-json"));
const queues = [names.importQueue, names.importDlq, names.eventQueue, names.eventDlq];
const queuesThere = new Set(items(answer("queues", "list", "--per-page", "100")).map((q) => q.queue_name));
for (const store of stores) {
  if (!idIn(store.field).empty) {
    console.log(`there     ${store.what} ${store.name}`);
    continue;
  }
  const existing = items(answer(...store.list)).find((one) => (one.name ?? one.title) === store.name);
  if (!create) console.log(`${existing ? "found   " : "missing "}  ${store.what} ${store.name}`);
  else {
    if (existing && store.field === "hyperdrive") throw new Error(`${store.name} exists already, but its password may be an old one. Ask before you change it.`);
    idIn(store.field).write(idOf(existing ?? answer(...store.make())));
    console.log(`${existing ? "found   " : "created "}  ${store.what} ${store.name}, and its ID is in ${CONFIG}`);
    if (store.field === "hyperdrive") fs.rmSync(REQUEST);
  }
}
for (const name of queues) {
  if (queuesThere.has(name)) console.log(`there     queue ${name}`);
  else if (!create) console.log(`missing   queue ${name}`);
  else {
    cf("queues", "create", "--queue-name", name);
    console.log(`created   queue ${name}`);
  }
}
console.log(create ? `\nNext: the sign-in tables.\n  node scripts/auth-tables.mjs ${environment}` : "\nIs this the right account? Then run it again with --create.");
