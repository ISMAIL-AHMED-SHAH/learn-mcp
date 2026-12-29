// Runs one SQL statement as one company and prints the rows. It cannot change anything.
//   node scripts/query.mjs <companyId> "select ..." [--csv file.csv] [--staging|--production]
import fs from "node:fs";
import { args, connect } from "./connect.mjs";

const [orgId, sql, csv, file] = args;
if (!orgId || !sql || (csv && (csv !== "--csv" || !file))) throw new Error('Usage: node scripts/query.mjs <companyId> "<sql>" [--csv file.csv] [--staging|--production]');
const { client, query } = await connect();
try {
  await query("begin read only");
  await query("select set_config('app.tenant_id', $1, true)", [orgId]);
  const rows = await query(sql);
  await query("commit");
  // A cell that starts with = + - @ could run as a formula in Excel, so text like that gets a quote in front.
  const cell = (v) => (typeof v === "string" && /^[=+\-@]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : String(v ?? "")).replaceAll('"', '""');
  if (!file) console.table(rows);
  else {
    fs.writeFileSync(file, [Object.keys(rows[0] ?? {}), ...rows.map((r) => Object.values(r))].map((r) => r.map((v) => `"${cell(v)}"`).join(",")).join("\r\n") + "\r\n");
    console.log(`${rows.length} rows in ${file}`);
  }
} finally {
  await client.end();
}
