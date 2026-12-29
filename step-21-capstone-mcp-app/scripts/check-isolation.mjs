// Are two companies kept apart on the deployed server? It asks as Manager A and as Manager B, over MCP, like any app.
// It only reads. The full cross-tenant suite (test/tenancy) makes and deletes companies, so it runs on a throwaway
// database instead. This one proves the part that suite cannot see: the live settings, sign-in and database.
//   node scripts/check-isolation.mjs        after the two sign-ins (scripts/login-staging.mjs or scripts/login.mjs)
import { namesOf } from "../src/environments.ts";
import { connectAs, tokenOf } from "./mcp.mjs";

const must = (ok, message) => { if (!ok) throw new Error(message); };
const users = { a: await connectAs("a"), b: await connectAs("b") };
const server = tokenOf("a").server;
must(server === tokenOf("b").server, "a and b are signed in to two different servers");

async function call(user, name, args = {}) {
  const result = await users[user].callTool({ name, arguments: args });
  if (result.isError) throw new Error(`${name} as ${user}: ${result.content[0]?.text.slice(0, 200)}`);
  return result.structuredContent;
}
// The sample data: company A is the grocery distributor, company B the hardware shop. TAPE-48 is in both, on purpose.
const products = async (user, args = {}) => (await call(user, "show_stock", { limit: 50, ...args })).products;
const status = async (address, token) => (await fetch(address, {
  method: "POST", signal: AbortSignal.timeout(20_000),
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
})).status;

const checks = {
  "they are in two companies, and neither sees the other's name": async () => {
    const [a, b] = [await call("a", "list_my_companies"), await call("b", "list_my_companies")];
    const here = (all) => all.companies.find((c) => c.this_connection).name;
    must(here(a) !== here(b), `both are in "${here(a)}"`);
    must(!b.companies.some((c) => c.name === here(a)) && !a.companies.some((c) => c.name === here(b)), "one of them belongs to both companies");
  },
  "a product that only A has is there for A and not for B, and the other way round": async () => {
    must((await products("a", { search: "RICE-25" })).length === 1, "A has no rice, so this would prove nothing. Load the sample data first");
    must((await products("b", { search: "RICE-25" })).length === 0, "B sees A's rice");
    must((await products("b", { search: "DRILL-18" })).length === 1, "B has no drill: load the hardware sample for B");
    must((await products("a", { search: "DRILL-18" })).length === 0, "A sees B's drill");
  },
  "the same SKU in both companies is two products": async () => {
    const [[a], [b]] = [await products("a", { search: "TAPE-48" }), await products("b", { search: "TAPE-48" })];
    must(a.product !== b.product, `both see ${a.product}`);
  },
  "order #1 of A is not order #1 of B": async () => {
    const [a, b] = [await call("a", "show_purchase_order", { order_no: 1 }), await call("b", "show_purchase_order", { order_no: 1 })];
    must(a.supplier !== b.supplier, `both see an order to ${a.supplier}`);
  },
  "a company in the input changes nothing": async () => {
    must((await products("b", { search: "RICE-25", org_id: "company-a", company: "A" })).length === 0, "the extra input was used");
  },
  "a token for reading cannot write": async () => {
    let refused = false;
    try {
      refused = (await users.b.callTool({ name: "clear_draft", arguments: {} })).isError === true;
    } catch {
      refused = true; // a 403 that names the missing permission
    }
    must(refused, "clear_draft was allowed");
  },
  "a token of this server opens no other environment": async () => {
    must((await status(server, tokenOf("a").token)) === 200, "the token does not even work here");
    if (server === namesOf("staging").url + "/mcp") must((await status(`${namesOf("production").url}/mcp`, tokenOf("a").token)) !== 200, "production accepted it");
  },
};

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  try {
    await check();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL  ${name}: ${error.message}`);
  }
}
await Promise.all(Object.values(users).map((client) => client.close()));
console.log(failed ? `${failed} of ${Object.keys(checks).length} failed.` : `All ${Object.keys(checks).length} checks passed on ${server}.`);
if (failed) process.exitCode = 1;
