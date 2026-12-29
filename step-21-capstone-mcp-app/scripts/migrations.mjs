// Applies the numbered SQL files in db/migrations/ once each, in order, to ONE database,
// and records them in that database's own schema_migrations table.
import fs from "node:fs";
import path from "node:path";

const dir = path.join("db", "migrations");

export async function applyMigrations(client) {
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  await client.query(
    "create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await client.query("select name from public.schema_migrations")).rows.map((r) => r.name));
  let applied = 0;
  for (const f of files) {
    if (done.has(f)) { console.log("skip ", f); continue; }
    console.log("apply", f);
    await client.query("begin");
    try {
      await client.query(fs.readFileSync(path.join(dir, f), "utf8"));
      await client.query("insert into public.schema_migrations (name) values ($1)", [f]);
      await client.query("commit");
      applied++;
    } catch (e) {
      await client.query("rollback");
      throw new Error(f + ": " + e.message);
    }
  }
  return applied;
}
