// The test world: three companies in one database, kept apart by the queries and by row-level security.
//   test-a  grocery   alice (admin), bob, dave, zoe (members)
//   test-b  hardware  carol (admin)
//   test-e  grocery   erin (admin), frank, zoe (members)    <- the same data as A, so a mix-up is not visible in the SKUs
// zoe belongs to two companies, so one person can hold two different tokens.
// Every product's NAME carries a tag ("[A]"), so a row that reaches the wrong company is visible in the data itself.
import { env } from "cloudflare:workers";
import { removeCompany, seedCompany, type SampleName } from "../../src/seed";
import { callTool, setupAuthDb, type Claims } from "../helpers";
import { asCompany, openDb, ownerUrl } from "../helpers.db";

export const A = "test-a";
export const B = "test-b";
export const E = "test-e";
export const TAG: Record<string, string> = { [A]: "[A]", [B]: "[B]", [E]: "[E]" };
const DATA: Record<string, SampleName> = { [A]: "grocery", [B]: "hardware", [E]: "grocery" };

const client = "test-client";
export const alice = { sub: "u-alice", org_id: A, azp: client };
export const bob = { sub: "u-bob", org_id: A, azp: client };
export const carol = { sub: "u-carol", org_id: B, azp: client };
export const erin = { sub: "u-erin", org_id: E, azp: client };
export const frank = { sub: "u-frank", org_id: E, azp: client };
export const zoeInA: Claims = { sub: "u-zoe", org_id: A, azp: client };
export const zoeInE: Claims = { sub: "u-zoe", org_id: E, azp: client };

type Db = Awaited<ReturnType<typeof openDb>>;
export const settings = env as unknown as { DEV_DATABASE_URL: string };
export const connectorUrl = settings.DEV_DATABASE_URL;

// Sign-in tables (D1) for the three companies. No Postgres needed.
export async function setupTenancyAuth(): Promise<void> {
  await setupAuthDb(); // alice, bob, carol, dave; companies A and B
  const now = new Date().toISOString();
  const run = (sql: string, ...v: unknown[]) => env.AUTH_DB.prepare(sql).bind(...v).run();
  for (const [id, name] of [["u-erin", "Erin"], ["u-frank", "Frank"], ["u-zoe", "Zoe"], ["u-gina", "Gina"]]) {
    await run('INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES (?1,?2,?3,0,?4,?4)', id, name, `${id}@example.com`, now);
  }
  await run('INSERT INTO "organization" ("id","name","slug","createdAt") VALUES (?1,?2,?3,?4)', E, "Company E", E, now);
  for (const [id, org, user, role] of [["m5", E, "u-erin", "admin"], ["m6", E, "u-frank", "member"], ["m7", A, "u-zoe", "member"], ["m8", E, "u-zoe", "member"]]) {
    await run('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)', id, org, user, role, now);
  }
}

export type World = { shared: Db; app: Db };

// shared: the OWNER's connection. app: the role that the Worker uses.
export async function setupTenancyData(): Promise<World> {
  const url = new URL(connectorUrl);
  url.searchParams.delete("channel_binding");
  const world = { shared: await openDb(ownerUrl()), app: await openDb(url.toString()) };
  await freshData(world);
  return world;
}

const emptyLog = (world: World, org: string) => asCompany(world.shared.query, org, "delete from public.audit_log where org_id = $1", [org]);

// Puts all three companies back to a clean, tagged copy of the sample data.
export async function freshData(world: World): Promise<void> {
  for (const org of [A, B, E]) {
    await seedCompany(world.shared.query, org, DATA[org]);
    await asCompany(world.shared.query, org, `update public.products set name = name || ' ${TAG[org]}' where org_id = $1`, [org]);
    await emptyLog(world, org);
  }
}

// The products a company sees through a tool. Every one must carry that company's own tag.
export async function productsSeenBy(claims: Claims): Promise<string[]> {
  const r = await callTool(claims, "show_stock", { limit: 50 });
  return (r.structuredContent!.products as { product: string }[]).map((row) => row.product);
}

export const stockOf = async (world: World, sku: string, org = A) =>
  Number((await asCompany(world.shared.query, org, "select sum(m.change)::int as n from public.stock_movements m join public.products p on p.org_id = m.org_id and p.id = m.product_id where m.org_id = $1 and p.sku = $2", [org, sku]))[0].n);
export const statusOf = async (world: World, order: number, org = A) =>
  (await asCompany(world.shared.query, org, "select status from public.purchase_orders where org_id = $1 and order_no = $2", [org, order]))[0]?.status;
export const countOrders = async (world: World, org = A) =>
  Number((await asCompany(world.shared.query, org, "select count(*)::int as n from public.purchase_orders where org_id = $1", [org]))[0].n);

export async function teardownTenancyData(world: World): Promise<void> {
  settings.DEV_DATABASE_URL = connectorUrl;
  for (const org of [A, B, E]) {
    await removeCompany(world.shared.query, org);
    await emptyLog(world, org);
  }
}
