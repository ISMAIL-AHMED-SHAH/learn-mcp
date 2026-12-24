// Runs every named question and comparison for one company and prints a short summary.
// Usage: node scripts/check-questions.mjs demo
import { paramsFor } from "../src/db.ts";
import { COMPARISONS, QUESTIONS } from "../src/questions.ts";
import { args, connect } from "./connect.mjs";

const org = args[0] ?? "demo";
const { client, query } = await connect();
await query("select set_config('app.tenant_id', $1, false)", [org]);
const run = (sql) => query(sql, paramsFor(sql, org, 3));
for (const [name, q] of Object.entries(QUESTIONS)) {
  const rows = await run(q.sql);
  console.log("\n== " + name + " (" + rows.length + " rows)");
  console.table(rows.slice(0, 2));
}
for (const [name, c] of Object.entries(COMPARISONS)) {
  const flat = await run(c.flat);
  const normalized = await run(c.normalized);
  console.log("\n== compare " + name + ": flat " + flat.length + " rows, normalized " + normalized.length + " rows");
  console.table(flat.slice(0, 2));
  console.table(normalized.slice(0, 2));
}
await client.end();
