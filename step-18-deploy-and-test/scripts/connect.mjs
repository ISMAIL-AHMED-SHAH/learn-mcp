// How the scripts connect: with the OWNER's connection string, from a git-ignored file.
// The Worker never uses these files.
//   .dev.vars.owner        OWNER_DATABASE_URL for the development branch (default)
//   .dev.vars.staging      OWNER_DATABASE_URL for the branch step-18-staging (with --staging)
//   .dev.vars.production   OWNER_DATABASE_URL for the branch step-18 (with --production)
// cf reads .dev.vars.<mode> too, but only for a local run in that mode, which this step never does.
// connect() opens the database named in that string. connect("stockroom_enterprise") opens
// another database of the same branch (a dedicated tenant database).
import fs from "node:fs";
import { Client as NeonClient, neonConfig } from "@neondatabase/serverless";
import pg from "pg";
import { DATABASE_BY_BINDING } from "../src/tenant-databases.ts";

const flags = ["--staging", "--production"];
const asked = flags.filter((flag) => process.argv.includes(flag));
if (asked.length > 1) throw new Error("Choose one: --staging or --production.");
// "development", "staging" or "production", as in src/environments.ts.
export const environment = asked[0]?.slice(2) ?? "development";
export const args = process.argv.slice(2).filter((a) => !flags.includes(a));

export function ownerUrl() {
  // For CI, which only has a throwaway database. With a flag the file always decides, so a variable that was left
  // in the terminal cannot send a staging command to production.
  if (environment === "development" && process.env.OWNER_DATABASE_URL) return process.env.OWNER_DATABASE_URL;
  const file = environment === "development" ? ".dev.vars.owner" : `.dev.vars.${environment}`;
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((l) => l.startsWith("OWNER_DATABASE_URL="));
  if (!line) throw new Error(`OWNER_DATABASE_URL not found in ${file}`);
  return line.slice("OWNER_DATABASE_URL=".length).trim();
}

export async function connect(database = null) {
  const url = new URL(ownerUrl());
  if (database) url.pathname = `/${database}`;
  url.searchParams.delete("channel_binding");
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  // Neon is reached over port 443, because some networks block Postgres port 5432.
  neonConfig.webSocketConstructor = globalThis.WebSocket;
  const Client = local ? pg.Client : NeonClient;
  const client = new Client({ connectionString: url.toString() });
  client.on("error", (e) => console.error("connection error:", e.message));
  await client.connect();
  const query = async (text, params = []) => (await client.query(text, params)).rows;
  console.log(`database host: ${url.hostname}  database: ${url.pathname.slice(1)}${environment === "development" ? "" : ` (${environment.toUpperCase()})`}`);
  return { client, query, url };
}

// Which database holds this company's data? Asks the router's table in the shared database.
// Returns a database name, or null for the shared one.
export async function databaseFor(orgId) {
  const { client, query } = await connect();
  try {
    await query("begin");
    await query("select set_config('app.tenant_id', $1, true)", [orgId]);
    const [row] = await query("select db_binding from public.tenants where org_id = $1", [orgId]);
    await query("commit");
    const database = row ? DATABASE_BY_BINDING[row.db_binding] : null;
    if (database === undefined) throw new Error(`Unknown database binding: ${row.db_binding}`);
    return database;
  } finally {
    await client.end();
  }
}
