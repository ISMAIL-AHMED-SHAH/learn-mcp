import { Client as NeonClient } from "@neondatabase/serverless";
import { Client as PgClient } from "pg";
import { inSpan } from "./trace";

export type Row = Record<string, unknown>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;

export type DbEnv = {
  // Production: Hyperdrive pools the connections to Neon, as the connector role.
  HYPERDRIVE: { connectionString: string };
  // Local development and tests only (.dev.vars). Never set this as a deployed secret:
  // it would skip Hyperdrive.
  DEV_DATABASE_URL?: string;
  // "true" on a network that blocks Postgres port 5432: talk to Neon over port 443.
  DB_OVER_WEBSOCKET?: string;
};

// An error that is safe to show. Postgres messages can quote row values, so they are dropped.
export class DatabaseError extends Error {
  readonly code: string;
  readonly type: string; // for logs and traces (src/trace.ts)
  constructor(code: string) {
    super("The database request failed. Nothing was changed. Try again.");
    this.code = code;
    this.type = `database_${code}`;
  }
}

async function connect(env: DbEnv) {
  const url = new URL(env.DEV_DATABASE_URL || env.HYPERDRIVE.connectionString);
  url.searchParams.delete("channel_binding");
  const options = { connectionString: url.toString() };
  const client =
    env.DB_OVER_WEBSOCKET === "true" ? (new NeonClient(options) as unknown as PgClient) : new PgClient(options);
  client.on("error", () => {}); // a dropped socket surfaces on the next query
  await client.connect();
  return client;
}

// THE ONLY WAY A TOOL REACHES THE BUSINESS DATABASE.
// One transaction, with the company set for that transaction only (the third argument of
// set_config is true), so a pooled connection never carries a company to the next request.
// The company comes from the verified token, never from tool input.
// Tools do not call this directly: the tenant module hands them who.inCompany, so they cannot name a company.
export function forTenant<T>(
  ctx: { env: DbEnv; orgId: string },
  fn: (query: Query) => Promise<T>,
): Promise<T> {
  return inSpan("db transaction", { org: ctx.orgId }, () => transaction(ctx, fn));
}

// Which kind of statement, for its span. Never the statement itself.
const kindOf = (text: string) => /^\s*([a-z]{1,12})\b/i.exec(text)?.[1].toLowerCase() ?? "other";

async function transaction<T>(
  ctx: { env: DbEnv; orgId: string },
  fn: (query: Query) => Promise<T>,
): Promise<T> {
  let client: PgClient | undefined;
  try {
    client = await inSpan("db connect", {}, () => connect(ctx.env));
    const c = client;
    const query: Query = (text, params = []) =>
      inSpan(`db ${kindOf(text)}`, {}, async (add) => {
        const { rows } = await c.query(text, params);
        add({ "db.rows": rows.length });
        return rows;
      });
    await query("begin");
    await query("select set_config('app.tenant_id', $1, true)", [ctx.orgId]);
    const result = await fn(query);
    await query("commit");
    return result;
  } catch (error) {
    await client?.query("rollback").catch(() => {});
    if (error instanceof ToolError) throw error;
    const code = String((error as { code?: unknown }).code ?? "unknown");
    console.error(JSON.stringify({ org: ctx.orgId, event: "database_error", code })); // the code only: never rows, values or SQL
    throw new DatabaseError(code);
  } finally {
    await client?.end().catch(() => {});
  }
}

// A problem the model can fix (wrong name, bad cursor). Throwing it rolls the transaction back.
export class ToolError extends Error {
  readonly type = "tool_error";
}

