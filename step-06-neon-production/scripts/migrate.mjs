// Applies the numbered SQL files in db/migrations/ once each, in order, and records them.
// Usage: npm run migrate                  (development branch)
//        npm run migrate -- --production  (graded branch)
import fs from "node:fs";
import path from "node:path";
import { connect } from "./connect.mjs";

const dir = path.join("db", "migrations");
const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const { client } = await connect();
try {
  await client.query(
    "create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await client.query("select name from public.schema_migrations")).rows.map((r) => r.name));
  for (const f of files) {
    if (done.has(f)) { console.log("skip ", f); continue; }
    console.log("apply", f);
    await client.query("begin");
    try {
      await client.query(fs.readFileSync(path.join(dir, f), "utf8"));
      await client.query("insert into public.schema_migrations (name) values ($1)", [f]);
      await client.query("commit");
    } catch (e) {
      await client.query("rollback");
      throw new Error(f + ": " + e.message);
    }
  }
  console.log("migrations up to date");
} finally {
  await client.end();
}
