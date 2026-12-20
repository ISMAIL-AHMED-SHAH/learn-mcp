// Test data is written with the OWNER's connection, on one client so transactions work.
import { env } from "cloudflare:workers";
import { Client as NeonClient } from "@neondatabase/serverless";
import { Client as PgClient } from "pg";
import type { Query } from "../src/db";

export const ownerUrl = () => {
  const url = (env as unknown as { OWNER_DATABASE_URL: string }).OWNER_DATABASE_URL;
  if (!url) throw new Error("Put OWNER_DATABASE_URL (development branch) in .dev.vars.owner");
  const clean = new URL(url);
  clean.searchParams.delete("channel_binding");
  return clean.toString();
};

// Opens one connection, trying again if it does not open (a cold or slow network).
async function openClient(connectionString: string): Promise<PgClient> {
  const Client = (env as { DB_OVER_WEBSOCKET?: string }).DB_OVER_WEBSOCKET === "true" ? NeonClient : PgClient;
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const client = new Client({ connectionString, connectionTimeoutMillis: 10_000, query_timeout: 30_000 }) as PgClient;
    client.on("error", () => {});
    try {
      await client.connect();
      return client;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

// A connection is opened for each unit of work ("begin" ... "commit") and closed when it ends.
// Nothing stays open between tests: a Worker may hold only a few open connections at once, and
// the tool requests under test need them. (A statement outside a transaction also gets its own
// short connection.)
export async function openDb(connectionString: string) {
  let client: PgClient | null = null;
  let inTransaction = false;
  const release = () => {
    const done = client;
    client = null;
    inTransaction = false;
    done?.end().catch(() => {});
  };
  const query: Query = async (text, params = []) => {
    let rows;
    for (let attempt = 1; ; attempt++) {
      client ??= await openClient(connectionString);
      const wasInTransaction = inTransaction;
      try {
        rows = (await client.query(text, params)).rows;
        break;
      } catch (error) {
        const dropped = /connection|terminated|not queryable|timeout/i.test(String((error as Error).message));
        if (dropped) release();
        // A connection that dies before a unit of work has started is simply replaced.
        if (dropped && !wasInTransaction && attempt < 3) continue;
        throw error;
      }
    }
    if (/^\s*begin\b/i.test(text)) inTransaction = true;
    if (/^\s*(commit|rollback)\b/i.test(text) || !inTransaction) release();
    return rows;
  };
  return { query, end: async () => {} };
}

// Runs one statement as a company, the way the policies require.
export async function asCompany(query: Query, orgId: string, text: string, params: unknown[] = []) {
  await query("begin");
  try {
    await query("select set_config('app.tenant_id', $1, true)", [orgId]);
    const rows = await query(text, params);
    await query("commit");
    return rows;
  } catch (error) {
    await query("rollback");
    throw error;
  }
}
