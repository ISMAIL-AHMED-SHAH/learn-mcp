// Are two companies kept apart on the deployed server? It asks as Manager A and as Manager B, over MCP, like any app.
// It only reads. The full cross-tenant suite (test/tenancy) makes and deletes companies, so it runs on a throwaway
// database instead. This one proves the part that suite cannot see: the live settings, sign-in and database.
//   node scripts/check-isolation.mjs        after the two sign-ins (scripts/login.mjs)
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
const orders = async (user, args) => (await call(user, "list_orders", { limit: 50, ...args })).matching_orders;
// samples/oracle-company-a.csv: only company A has orders in 2025.
const ONLY_A = { from_date: "2025-10-01", to_date: "2025-10-31" };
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
  "orders that only A has are there for A and not for B": async () => {
    const [a, b] = [await orders("a", ONLY_A), await orders("b", ONLY_A)];
    must(a > 0, "A has none, so this would prove nothing. Import samples/oracle-company-a.csv first");
    must(b === 0, `B sees ${b}`);
  },
  "both see data, and not the same total": async () => {
    const [a, b] = [await orders("a", {}), await orders("b", {})];
    must(b > 0 && a > b, `A has ${a} orders and B has ${b}`);
  },
  "the totals of B do not hold A's sales": async () => {
    const { totals } = await call("b", "get_sales_summary", { group_by: "month", ...ONLY_A });
    must(totals.revenue === 0 && totals.orders === 0, `B sees ${totals.orders} orders`);
  },
  "a company in the input changes nothing": async () => {
    must((await orders("b", { ...ONLY_A, org_id: "company-a", company: "A" })) === 0, "the extra input was used");
  },
  "a call of A costs A one unit, and B none": async () => {
    const units = async (user) => (await call(user, "get_my_plan")).units_used;
    const [a, b] = [await units("a"), await units("b")];
    await orders("a", {});
    must((await units("a")) === a + 1, "A's count did not go up by one. Did somebody else use company A just now?");
    must((await units("b")) === b, "B's count moved");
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
  "the token works, and a changed one does not": async () => {
    const { token } = tokenOf("a");
    must((await status(server, token)) === 200, "the token does not even work here");
    must((await status(server, `${token.slice(0, -6)}AAAAAA`)) === 401, "a changed token was accepted");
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
