// How the scripts connect: with the OWNER's connection string, from a git-ignored file.
// The Worker never uses these files.
//   .dev.vars.owner        OWNER_DATABASE_URL for the development branch (default)
//   .dev.vars.production   OWNER_DATABASE_URL for the graded branch (with --production)
import fs from "node:fs";
import { Client as NeonClient, neonConfig } from "@neondatabase/serverless";
import pg from "pg";

export const production = process.argv.includes("--production");
export const args = process.argv.slice(2).filter((a) => a !== "--production");

export function ownerUrl() {
  if (process.env.OWNER_DATABASE_URL) return process.env.OWNER_DATABASE_URL;
  const file = production ? ".dev.vars.production" : ".dev.vars.owner";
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
  console.log(`database host: ${url.hostname}${production ? " (PRODUCTION)" : ""}`);
  return { client, query, url };
}
