// Runs every named question and comparison for one company and prints a short summary.
// Usage: node scripts/check-questions.mjs demo
import fs from "node:fs";
import { QUESTIONS, COMPARISONS } from "../src/questions.ts";
import { paramsFor, sqlFor } from "../src/db.ts";

const line = fs.readFileSync(".dev.vars", "utf8").split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
const run = sqlFor({ DATABASE_URL: line.slice("DATABASE_URL=".length) });
const org = process.argv[2] ?? "demo";
for (const [name, q] of Object.entries(QUESTIONS)) {
  const rows = await run(q.sql, paramsFor(q.sql, org, 3));
  console.log("\n== " + name + " (" + rows.length + " rows)");
  console.table(rows.slice(0, 2));
}
for (const [name, c] of Object.entries(COMPARISONS)) {
  const flat = await run(c.flat, paramsFor(c.flat, org, 3));
  const normalized = await run(c.normalized, paramsFor(c.normalized, org, 3));
  console.log("\n== compare " + name + ": flat " + flat.length + " rows, normalized " + normalized.length + " rows");
  console.table(flat.slice(0, 2));
  console.table(normalized.slice(0, 2));
}