// The tenant router: each company reaches ITS database, and only that one.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeCompanyData } from "../../src/company-life";
import { connectionStringFor, DatabaseError, forTenant } from "../../src/db";
import { resolveRoute, runnerFor } from "../../src/router";
import { seedCompany } from "../../src/seed";
import { DEDICATED_DATABASE } from "../../src/tenant-databases";
import { callTool } from "../helpers";
import { asCompany } from "../helpers.db";
import { A, alice, citiesSeenBy, E, erin, setupTenancyAuth, setupTenancyData, teardownTenancyData, TAG, type World } from "./world";

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));

const currentDb = (orgId: string, route: Parameters<typeof runnerFor>[2]) =>
  runnerFor(env, orgId, route)(async (query) => String((await query("select current_database() as db"))[0].db));

describe("the router", () => {
  it("sends a normal company to the shared database and an enterprise company to its own", async () => {
    expect(await resolveRoute(env, A)).toEqual({ tier: "shared", binding: "HYPERDRIVE", plan: "team" });
    expect(await resolveRoute(env, E)).toEqual({ tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE", plan: "team" });
    expect(await resolveRoute(env, "company-nobody-set-up")).toEqual({ tier: "shared", binding: "HYPERDRIVE", plan: "free" });
  });

  it("queries really land in different databases", async () => {
    const shared = await currentDb(A, await resolveRoute(env, A));
    const dedicated = await currentDb(E, await resolveRoute(env, E));
    expect(dedicated).toBe(DEDICATED_DATABASE);
    expect(shared).not.toBe(DEDICATED_DATABASE);
  });

  it("each company's rows exist in ITS database and nowhere else", async () => {
    const count = (db: World["shared"], org: string) =>
      asCompany(db.query, org, "select count(*)::int as n from public.orders where org_id = $1", [org]).then((r) => r[0].n);
    expect(await count(world.shared, A)).toBe(250);
    expect(await count(world.dedicated, E)).toBe(250);
    expect(await count(world.shared, E)).toBe(0); // E is not in the shared database
    expect(await count(world.dedicated, A)).toBe(0); // A is not in the dedicated one
  });

  it("tools serve each company from its own database", async () => {
    for (const [who, org] of [[alice, A], [erin, E]] as const) {
      const r = await callTool(who, "list_orders", { limit: 50 });
      expect(r.structuredContent!.matching_orders).toBe(250);
      const cities = await citiesSeenBy(who);
      expect(cities.length).toBeGreaterThan(0);
      for (const city of cities) expect(city.endsWith(TAG[org]), `${org}: ${city}`).toBe(true);
    }
  });

  it("a company sent to the WRONG database still sees nothing of another company's", async () => {
    // Misroute A to the dedicated database and E to the shared one: row-level security still
    // holds, and the data is simply not there.
    const misA = await runnerFor(env, A, { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE" })((q) =>
      q("select count(*)::int as n from public.orders"),
    );
    const misE = await runnerFor(env, E, { tier: "shared", binding: "HYPERDRIVE" })((q) =>
      q("select count(*)::int as n from public.orders"),
    );
    expect(misA[0].n).toBe(0);
    expect(misE[0].n).toBe(0);
  });

  it("an enterprise company without its Hyperdrive binding fails, it never falls back to the shared database", async () => {
    const noEnterprise = { HYPERDRIVE: { connectionString: "postgresql://x:y@localhost/shared" } };
    expect(() => connectionStringFor(noEnterprise, "HYPERDRIVE_ENTERPRISE")).toThrow(DatabaseError);
    await expect(forTenant({ env: noEnterprise, orgId: E, binding: "HYPERDRIVE_ENTERPRISE" }, async () => 1)).rejects.toThrow(DatabaseError);
  });

  it("the dedicated database stays in step with the shared one (same migrations)", async () => {
    const names = (db: World["shared"]) => db.query("select name from public.schema_migrations order by name");
    expect(await names(world.dedicated)).toEqual(await names(world.shared));
  });
});

describe("the tenants table", () => {
  it("a company reads only its own row, and cannot write it (no choosing its own database)", async () => {
    const asApp = (org: string, sql: string) => asCompany(world.app.query, org, sql);
    expect(await asApp(E, "select org_id from public.tenants")).toEqual([{ org_id: E }]);
    expect(await asApp(A, "select org_id from public.tenants")).toEqual([]); // A has no row, and cannot see E's
    await expect(asApp(A, `insert into public.tenants (org_id, tier, db_binding) values ('${A}', 'enterprise', 'HYPERDRIVE_ENTERPRISE')`)).rejects.toThrow(/permission denied/);
    await expect(asApp(E, "update public.tenants set tier = 'shared', db_binding = 'HYPERDRIVE'")).rejects.toThrow(/permission denied/);
    await expect(asApp(E, "delete from public.tenants")).rejects.toThrow(/permission denied/);
  });

  it("a tier and its binding must agree", async () => {
    await expect(
      asCompany(world.shared.query, "test-x", "insert into public.tenants (org_id, tier, db_binding) values ('test-x', 'enterprise', 'HYPERDRIVE')"),
    ).rejects.toThrow(/check/);
  });
});

describe("closing a company", () => {
  it("deletes that company's rows and settings, and nobody else's", async () => {
    await seedCompany(world.shared.query, "test-close");
    await asCompany(world.shared.query, "test-close", "insert into public.company_settings (org_id) values ('test-close')");
    const deleted = await closeCompanyData(world.shared.query, "test-close");
    expect(deleted).toMatchObject({ orders: 250, customers: expect.any(Number), company_settings: 1 });
    const left = await asCompany(world.shared.query, "test-close", "select count(*)::int as n from public.orders where org_id = 'test-close'");
    expect(left[0].n).toBe(0);
    const stillA = await asCompany(world.shared.query, A, "select count(*)::int as n from public.orders where org_id = 'test-a'");
    expect(stillA[0].n).toBe(250);
  });

  it("refuses the demo company and a bad id", async () => {
    await expect(closeCompanyData(world.shared.query, "demo")).rejects.toThrow(/demo/);
    await expect(closeCompanyData(world.shared.query, "a'; drop table x; --")).rejects.toThrow();
  });
});
