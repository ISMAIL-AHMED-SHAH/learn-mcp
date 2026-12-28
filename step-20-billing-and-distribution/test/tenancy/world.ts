// The test world for step 7: three companies in two databases.
//   test-a  shared tier      alice (admin), bob (member), zoe (member)
//   test-b  shared tier      carol (admin)
//   test-e  ENTERPRISE tier  erin (admin), frank (member), zoe (member)  <- its own database
// zoe belongs to two companies, so one person can hold two different tokens.
// Every customer's CITY carries a tag ("[A]", "[B]", "[E]"), so a row that reaches the wrong
// company is visible in the data itself, not only in a count. (The city, not the name: the
// name is how the flat spreadsheet and the normalized tables are compared.)
import { env } from "cloudflare:workers";
import { closeCompanyData } from "../../src/company-life";
import { removeCompany, seedCompany } from "../../src/seed";
import { DEDICATED_DATABASE } from "../../src/tenant-databases";
import { callTool, setupAuthDb, type Claims } from "../helpers";
import { asCompany, openDb, ownerUrl, setPlan } from "../helpers.db";

export const A = "test-a";
export const B = "test-b";
export const E = "test-e";
export const TAG: Record<string, string> = { [A]: "[A]", [B]: "[B]", [E]: "[E]" };

const client = "test-client";
export const alice = { sub: "u-alice", org_id: A, azp: client };
export const bob = { sub: "u-bob", org_id: A, azp: client };
export const carol = { sub: "u-carol", org_id: B, azp: client };
export const erin = { sub: "u-erin", org_id: E, azp: client };
export const frank = { sub: "u-frank", org_id: E, azp: client };
export const zoeInA: Claims = { sub: "u-zoe", org_id: A, azp: client };
export const zoeInE: Claims = { sub: "u-zoe", org_id: E, azp: client };

type Db = Awaited<ReturnType<typeof openDb>>;
export const settings = env as unknown as { DEV_DATABASE_URL: string; HYPERDRIVE_ENTERPRISE: unknown };
export const connectorUrl = settings.DEV_DATABASE_URL;

export function dedicatedUrl(from: string): string {
  const url = new URL(from);
  url.pathname = `/${DEDICATED_DATABASE}`;
  return url.toString();
}

// Sign-in tables (D1) for the three companies. No Postgres needed.
export async function setupTenancyAuth(): Promise<void> {
  await setupAuthDb(); // alice, bob, carol, dave; companies A and B
  const now = new Date().toISOString();
  const run = (sql: string, ...v: unknown[]) => env.AUTH_DB.prepare(sql).bind(...v).run();
  for (const [id, name] of [["u-erin", "Erin"], ["u-frank", "Frank"], ["u-zoe", "Zoe"], ["u-gina", "Gina"]]) {
    await run(
      'INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES (?1,?2,?3,0,?4,?4)',
      id, name, `${id}@example.com`, now,
    );
  }
  await run('INSERT INTO "organization" ("id","name","slug","createdAt") VALUES (?1,?2,?3,?4)', E, "Company E", E, now);
  for (const [id, org, user, role] of [
    ["m5", E, "u-erin", "admin"],
    ["m6", E, "u-frank", "member"],
    ["m7", A, "u-zoe", "member"],
    ["m8", E, "u-zoe", "member"],
  ]) {
    await run('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)', id, org, user, role, now);
  }
}

export type World = { shared: Db; dedicated: Db; app: Db };

// Opens the OWNER connections to both databases and seeds the three companies.
export async function setupTenancyData(): Promise<World> {
  const shared = await openDb(ownerUrl());
  let dedicated: Db;
  try {
    dedicated = await openDb(dedicatedUrl(ownerUrl()));
  } catch {
    throw new Error(
      `The dedicated database "${DEDICATED_DATABASE}" is not reachable. Create and migrate it first: ` +
        "node scripts/create-tenant-database.mjs, then npm run migrate:all",
    );
  }
  const url = new URL(connectorUrl);
  url.searchParams.delete("channel_binding");
  const app = await openDb(url.toString()); // the same role the Worker uses
  const world = { shared, dedicated, app };
  // The router's table: company E lives in the dedicated database.
  await asCompany(shared.query, E, "delete from public.tenants where org_id = $1", [E]);
  await asCompany(
    shared.query, E,
    "insert into public.tenants (org_id, tier, db_binding) values ($1, 'enterprise', 'HYPERDRIVE_ENTERPRISE')", [E],
  );
  await freshData(world);
  return world;
}

async function tagged(db: Db, org: string): Promise<void> {
  await seedCompany(db.query, org);
  await asCompany(db.query, org, `update public.customers set city = city || ' ${TAG[org]}' where org_id = $1`, [org]);
}

// Puts all three companies back to a clean, tagged copy of the demo data.
export async function freshData(world: World): Promise<void> {
  await closeCompanyData(world.shared.query, A);
  await closeCompanyData(world.shared.query, B);
  await closeCompanyData(world.dedicated.query, E);
  await tagged(world.shared, A);
  await tagged(world.shared, B);
  await tagged(world.dedicated, E);
  for (const org of [A, B, E]) await setPlan(world.shared.query, org, "team"); // the plans are always in the shared database
}

// The cities a company sees through a tool. Every one must carry that company's own tag.
export async function citiesSeenBy(claims: Claims): Promise<string[]> {
  const r = await callTool(claims, "get_sales_summary", { group_by: "city", limit: 20 });
  return (r.structuredContent!.rows as { label: string }[]).map((row) => row.label);
}

export async function teardownTenancyData(world: World): Promise<void> {
  settings.DEV_DATABASE_URL = connectorUrl;
  await removeCompany(world.shared.query, A);
  await removeCompany(world.shared.query, B);
  await closeCompanyData(world.shared.query, A);
  await closeCompanyData(world.shared.query, B);
  await closeCompanyData(world.dedicated.query, E);
  await asCompany(world.shared.query, E, "delete from public.tenants where org_id = $1", [E]);
}
