import { Client as NeonClient } from "@neondatabase/serverless";
import { Client as PgClient } from "pg";
import { DEDICATED_DATABASE, SHARED_BINDING, type TenantBinding } from "./tenant-databases";

export type Row = Record<string, unknown>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;

export type DbEnv = {
  // Production: Hyperdrive pools the connections to Neon, as the connector role.
  // One Hyperdrive config per database: the shared one, and one per dedicated database.
  HYPERDRIVE: { connectionString: string };
  HYPERDRIVE_ENTERPRISE?: { connectionString: string };
  // Local development and tests only (.dev.vars). Never set this as a deployed secret:
  // it would skip Hyperdrive. The dedicated database is the same branch, same role, other name.
  DEV_DATABASE_URL?: string;
  // "true" on a network that blocks Postgres port 5432: talk to Neon over port 443.
  DB_OVER_WEBSOCKET?: string;
};

// An error that is safe to show. Postgres messages can quote row values, so they are dropped.
export class DatabaseError extends Error {
  readonly code: string;
  constructor(code: string) {
    super("The database request failed. Nothing was changed. Try again.");
    this.code = code;
  }
}

// The connection string for one database. Only the router decides which binding a company uses.
export function connectionStringFor(env: DbEnv, binding: TenantBinding): string {
  if (env.DEV_DATABASE_URL) {
    const url = new URL(env.DEV_DATABASE_URL);
    if (binding !== SHARED_BINDING) url.pathname = `/${DEDICATED_DATABASE}`;
    return url.toString();
  }
  const hyperdrive = env[binding];
  if (!hyperdrive) throw new DatabaseError("not_configured");
  return hyperdrive.connectionString;
}

// A connection that does not open in 10 seconds is dropped and tried again (3 tries in all).
// Only the OPENING of the connection is retried, before any statement has run, so a retry can
// never repeat a write. A query that runs longer than 30 seconds fails instead of hanging.
const CONNECT_TIMEOUT_MS = 10_000;
const QUERY_TIMEOUT_MS = 30_000;
const CONNECT_TRIES = 3;

async function connect(env: DbEnv, binding: TenantBinding) {
  const url = new URL(connectionStringFor(env, binding));
  url.searchParams.delete("channel_binding");
  const options = {
    connectionString: url.toString(),
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  };
  let lastError: unknown;
  for (let attempt = 1; attempt <= CONNECT_TRIES; attempt++) {
    const client =
      env.DB_OVER_WEBSOCKET === "true" ? (new NeonClient(options) as unknown as PgClient) : new PgClient(options);
    client.on("error", () => {}); // a dropped socket surfaces on the next query
    try {
      await client.connect();
      return client;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
    }
  }
  throw lastError;
}

// THE ONLY WAY A TOOL REACHES THE BUSINESS DATABASE.
// One transaction, with the company set for that transaction only (the third argument of
// set_config is true), so a pooled connection never carries a company to the next request.
// The company comes from the verified token, never from tool input.
// Tools do not call this directly: the tenant module hands them ctx.inCompany, which already
// knows which database (binding) this company lives in.
//
// A connection that drops is not the tool's fault. If it drops BEFORE the tool's first
// statement, the whole thing is simply tried again (up to 3 times). Once the tool has started,
// it is only run again when the caller says it is safe to (idempotent: true, for pure reads).
export async function forTenant<T>(
  ctx: { env: DbEnv; orgId: string; binding?: TenantBinding },
  fn: (query: Query) => Promise<T>,
  options: { idempotent?: boolean } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    let client: PgClient | undefined;
    let started = false; // has the tool's own code started to run?
    try {
      client = await connect(ctx.env, ctx.binding ?? SHARED_BINDING);
      const c = client;
      const query: Query = async (text, params = []) => (await c.query(text, params)).rows;
      await query("begin");
      // The company for this transaction only, plus two limits: a statement that runs for 20
      // seconds, or waits 5 seconds for a lock, is cancelled instead of hanging the request.
      await query(
        "select set_config('app.tenant_id', $1, true), set_config('statement_timeout', '20s', true), set_config('lock_timeout', '5s', true)",
        [ctx.orgId],
      );
      started = true;
      const result = await fn(query);
      await query("commit");
      return result;
    } catch (error) {
      if (client) await within(3000, client.query("rollback").catch(() => {}));
      if (error instanceof ToolError) throw error;
      if (isConnectionError(error) && attempt < 3 && (!started || options.idempotent)) continue;
      const code = String((error as { code?: unknown }).code ?? "unknown");
      // The code only: never rows, values or SQL. A driver error (no Postgres code) has no
      // data in its message, so a short piece of it is kept to tell a dropped connection from a bug.
      console.error("database error", code, code === "unknown" ? String((error as Error).message).slice(0, 100) : "");
      throw new DatabaseError(code);
    } finally {
      // Closing a broken connection can wait forever, so it only gets a few seconds.
      if (client) await within(3000, client.end().catch(() => {}));
    }
  }
}

// A dropped or stuck connection (a driver error), as opposed to an error PostgreSQL itself sent.
function isConnectionError(error: unknown): boolean {
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return false; // a SQLSTATE: Postgres answered
  return /connection|terminated|socket|websocket|timeout|ECONN/i.test(String(message));
}

// Waits for a promise, but never longer than `ms`.
function within(ms: number, promise: Promise<unknown>): Promise<unknown> {
  return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))]);
}

// A problem the model can fix (wrong name, bad cursor). Throwing it rolls the transaction back.
export class ToolError extends Error {}

// $1 is always the company, $2 is a row limit. Send only the parameters the SQL uses.
export function paramsFor(text: string, org: string, limit: number): unknown[] {
  const used = Math.max(0, ...[...text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
  return [org, limit].slice(0, used);
}
