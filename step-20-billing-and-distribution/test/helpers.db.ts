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

export async function openDb(connectionString: string) {
  const Client = (env as { DB_OVER_WEBSOCKET?: string }).DB_OVER_WEBSOCKET === "true" ? NeonClient : PgClient;
  const client = new Client({ connectionString }) as PgClient;
  await client.connect();
  const query: Query = async (text, params = []) => (await client.query(text, params)).rows;
  // A socket opened in beforeAll belongs to that hook. Closing it from afterAll makes pg's
  // Workers socket throw after the tests finish, so the test runtime closes it for us.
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

// What a payment would do. In the server itself only src/stripe-webhook.ts writes this table.
export const setPlan = (query: Query, org: string, plan: "free" | "pro" | "team", ends_at: string | null = null) =>
  asCompany(query, org, `insert into public.company_plans (org_id, plan, status, ends_at) values ($1, $2, 'active', $3)
    on conflict (org_id) do update set plan = $2, status = 'active', ends_at = $3`, [org, plan, ends_at]);
