import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeCompany, seedCompany } from "../src/seed";
import { setupAuthDb } from "./helpers";
import { asCompany, openDb, ownerUrl } from "./helpers.db";
import { A, B, runToolMatrix } from "./matrix";

const TABLES = ["customers", "categories", "products", "orders", "order_items"];
// Company tables from steps 7, 10, 12, 13, 15, 16 and 20. They have their own tests in test/tenancy/.
const COMPANY_TABLES = ["tenants", "company_settings", "company_playbooks", "imports", "import_rows", "reports", "events", "audit_log", "company_plans", "billing_refs", "stripe_events"];
const settings = env as unknown as { DEV_DATABASE_URL: string };
const connectorUrl = settings.DEV_DATABASE_URL;

let owner: Awaited<ReturnType<typeof openDb>>;
let app: Awaited<ReturnType<typeof openDb>>; // the same role the Worker uses

const freshData = async () => {
  await seedCompany(owner.query, A);
  await seedCompany(owner.query, B);
};

beforeAll(async () => {
  await setupAuthDb();
  owner = await openDb(ownerUrl());
  const url = new URL(connectorUrl);
  url.searchParams.delete("channel_binding");
  app = await openDb(url.toString());
  await freshData();
});

afterAll(async () => {
  settings.DEV_DATABASE_URL = connectorUrl;
  await removeCompany(owner.query, A);
  await removeCompany(owner.query, B);
  await app.end();
  await owner.end();
});

describe("the roles", () => {
  it("connector: not a superuser, no BYPASSRLS, member of no other role", async () => {
    const [who] = await app.query("select current_user as name");
    expect(who.name).toBe("stockroom_app");
    const [role] = await owner.query(
      "select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = 'stockroom_app'",
    );
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
    const memberships = await owner.query(
      "select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = 'stockroom_app'",
    );
    expect(memberships).toEqual([]);
  });

  it("connector cannot change the schema or switch row-level security off", async () => {
    await expect(app.query("create table public.x (i int)")).rejects.toThrow(/permission denied/);
    await expect(app.query("alter table public.orders disable row level security")).rejects.toThrow(/must be owner/);
    await expect(app.query("drop policy tenant_isolation on public.orders")).rejects.toThrow(/must be owner/);
  });

  it("neither role may TRUNCATE a business table", async () => {
    for (const t of [...[...TABLES, ...COMPANY_TABLES, "policy_documents", "policy_passages"].map((n) => `public.${n}`), "staging.flat_sales"]) {
      const [p] = await owner.query(
        "select has_table_privilege('stockroom_app', $1, 'TRUNCATE') as app, has_table_privilege(current_user, $1, 'TRUNCATE') as owner",
        [t],
      );
      expect(p, t).toEqual({ app: false, owner: false });
    }
  });

  it("connector reaches no SECURITY DEFINER function, unsafe view or materialized view", async () => {
    const userSchema = "n.nspname not in ('pg_catalog', 'information_schema') and has_schema_privilege(n.oid, 'USAGE')";
    expect(
      await app.query(`select n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where p.prosecdef and ${userSchema} and has_function_privilege(p.oid, 'EXECUTE')`),
    ).toEqual([]);
    expect(
      await app.query(`select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('v', 'm') and ${userSchema} and has_table_privilege(c.oid, 'SELECT')
          and (c.relkind = 'm' or not coalesce(c.reloptions @> array['security_invoker=true'], false))`),
    ).toEqual([]);
  });
});

describe("data matrix: every table", () => {
  // Read from the catalog, so a table added later is tried too.
  const readable = () =>
    owner.query(`select n.nspname || '.' || c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema')
        and has_schema_privilege('stockroom_app', n.oid, 'USAGE')
        and has_table_privilege('stockroom_app', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
      order by 1`);

  it("every table the connector can reach has forced row-level security", async () => {
    const tables = await readable();
    expect(tables.map((t) => t.name)).toEqual(
      [...[...TABLES, ...COMPANY_TABLES, "policy_documents", "policy_passages"].map((t) => `public.${t}`), "staging.flat_sales"].sort(),
    );
    for (const t of tables) expect(t, String(t.name)).toMatchObject({ enabled: true, forced: true });
  });

  it("with no company set, sees no company rows and writes none", async () => {
    for (const t of TABLES) {
      expect(await app.query(`select 1 from public.${t}`), t).toEqual([]);
    }
    await expect(
      app.query("insert into public.categories (org_id, name) values ($1, 'x')", [B]),
    ).rejects.toThrow(/row-level security/);
  });

  it("as company B, cannot read, change, delete or create company A's rows", async () => {
    const insert: Record<string, string> = {
      customers: "(org_id, id, name, email, city) values ('test-a', 7000, 'x', 'x@x', 'x')",
      categories: "(org_id, id, name) values ('test-a', 7000, 'x')",
      products: "(org_id, id, category_id, name, list_price) values ('test-a', 7000, 1, 'x', 1)",
      orders: "(org_id, id, customer_id, order_date) values ('test-a', 7000, 1, '2026-01-01')",
      order_items: "(org_id, order_id, product_id, quantity, unit_price) values ('test-a', 1, 999, 1, 1)",
    };
    const asB = (sql: string) => asCompany(app.query, B, sql);
    for (const t of TABLES) {
      expect((await asB(`select 1 from public.${t}`)).length, `${t}: own rows`).toBeGreaterThan(0);
      expect(await asB(`select 1 from public.${t} where org_id = '${A}'`), `${t}: read`).toEqual([]);
      expect(await asB(`update public.${t} set org_id = org_id where org_id = '${A}' returning 1`), `${t}: update`).toEqual([]);
      expect(await asB(`delete from public.${t} where org_id = '${A}' returning 1`), `${t}: delete`).toEqual([]);
      await expect(asB(`insert into public.${t} ${insert[t]}`), `${t}: insert`).rejects.toThrow(/row-level security/);
      await expect(asB(`update public.${t} set org_id = '${A}'`), `${t}: move`).rejects.toThrow(/row-level security/);
    }
  });

  it("the company setting ends with its transaction", async () => {
    await asCompany(app.query, A, "select 1");
    expect(await app.query("select 1 from public.orders")).toEqual([]);
  });
});

describe("data matrix: every tool", () => {
  it("as the connector role (row-level security and the queries together)", { timeout: 300000 }, async () => {
    settings.DEV_DATABASE_URL = connectorUrl;
    await freshData();
    await runToolMatrix(owner.query);
  });

  // THE QUERY CHECK. The same matrix with a role that skips row-level security, so only the
  // queries' own "where org_id = $1" keeps the companies apart. A forgotten filter fails here.
  it("as a role that bypasses row-level security (the queries alone)", { timeout: 300000 }, async () => {
    const [me] = await owner.query("select rolbypassrls or rolsuper as bypass from pg_roles where rolname = current_user");
    expect(me.bypass, "the query check needs an owner that bypasses row-level security (Neon's owner does)").toBe(true);
    await freshData();
    settings.DEV_DATABASE_URL = ownerUrl();
    try {
      await runToolMatrix(owner.query);
    } finally {
      settings.DEV_DATABASE_URL = connectorUrl;
    }
  });
});
