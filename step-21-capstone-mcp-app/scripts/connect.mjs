// How the scripts connect: with the OWNER's connection string, from a git-ignored file.
// The Worker never uses these files.
//   .dev.vars.owner        OWNER_DATABASE_URL for a development database (default)
//   .dev.vars.staging      OWNER_DATABASE_URL for the branch staging of the Neon project (with --staging)
//   .dev.vars.production   OWNER_DATABASE_URL for its branch main (with --production)
// cf reads .dev.vars.<mode> too, but only for a local run in that mode, which this step never does.
import fs from "node:fs";
import { Client as NeonClient, neonConfig } from "@neondatabase/serverless";
import pg from "pg";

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

export async function connect() {
  const url = new URL(ownerUrl());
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
