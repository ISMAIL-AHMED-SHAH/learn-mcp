// Saves one company's order lines as a CSV file for Excel, to work out the oracle without Neon's website:
//   node scripts/order-lines.mjs <companyId> <file.csv> --staging
// It only lists the rows of verification/oracle.md's query. It adds nothing up: the sums are yours to make.
// The CSV is git-ignored. It is the owner's connection, so this must stay a script and never become a tool.
import fs from "node:fs";
import { args, connect, databaseFor } from "./connect.mjs";

const [orgId, file] = args;
if (!orgId || !file?.endsWith(".csv")) throw new Error("Usage: node scripts/order-lines.mjs <companyId> <file.csv> [--staging|--production]");
const sql = /```sql\r?\n([\s\S]*?);\r?\n```/.exec(fs.readFileSync("verification/oracle.md", "utf8"))?.[1];
if (!sql?.includes("'<companyId>'")) throw new Error("The query was not found in verification/oracle.md");

const { client, query } = await connect(await databaseFor(orgId));
try {
  await query("begin read only");
  await query("select set_config('app.tenant_id', $1, true)", [orgId]);
  const rows = await query(sql.replace("o.order_date,", "o.order_date::text as order_date,").replace("'<companyId>'", "$1"), [orgId]);
  await query("commit");
  if (rows.length === 0) throw new Error("This company has no orders. Check the company ID.");
  const cell = (value) => `"${String(value).replaceAll('"', '""')}"`;
  const lines = [Object.keys(rows[0]), ...rows.map((row) => Object.values(row))].map((row) => row.map(cell).join(","));
  fs.writeFileSync(file, `\uFEFF${lines.join("\r\n")}\r\n`); // the mark at the start tells Excel that it is UTF-8
  console.log(`Wrote ${rows.length} order lines to ${file}.`);
} finally {
  await client.end();
}
