import { neon } from "@neondatabase/serverless";

export type Row = Record<string, unknown>;

// One HTTP request per query, which works from a Worker and from any network.
export function sqlFor(env: { DATABASE_URL: string }) {
  const url = new URL(env.DATABASE_URL);
  url.searchParams.delete("channel_binding");
  const sql = neon(url.toString());
  return (text: string, params: unknown[] = []): Promise<Row[]> =>
    sql.query(text, params) as Promise<Row[]>;
}

// $1 is always the company, $2 is a row limit. Send only the parameters the SQL uses.
export function paramsFor(text: string, org: string, limit: number): unknown[] {
  const used = Math.max(0, ...[...text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
  return [org, limit].slice(0, used);
}