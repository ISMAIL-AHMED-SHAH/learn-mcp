// Cross-tenant isolation: act as one company and try to reach another one, through every
// door: the tools, raw SQL, tool arguments, resources, prompts and tokens.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { forTenant } from "../../src/db";
import { TOOL_RULES } from "../../src/tool-rules";
import { alice, bob, call, callTool, type Claims, unmark } from "../helpers";
import { asCompany, ownerUrl } from "../helpers.db";
import {
  A, connectorUrl, countOrders, E, erin, freshData, productsSeenBy, settings, setupTenancyAuth, setupTenancyData, stockOf, TAG,
  teardownTenancyData, zoeInA, zoeInE, type World,
} from "./world";

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));
beforeEach(() => freshData(world));

// Every tool that reads company data, with input that shows as much as possible.
const DASHBOARDS = [["kpis", "running_low", "sold_by_month", "top_products"], ["value_by_supplier", "open_orders", "urgent_buying", "draft"]];
const READS: [string, Record<string, unknown>][] = [
  ["show_stock", { limit: 50 }], ["show_stock", { show: "running_low" }], ["show_stock", { supplier: "Lucky" }],
  ...DASHBOARDS.map((blocks): [string, Record<string, unknown>] => ["show_inventory_dashboard", { blocks, from_date: "2026-10-01", to_date: "2026-12-31" }]),
  ["list_stock_movements", { limit: 50 }], ["list_stock_movements", { product: "TAPE-48", reason: "sold" }],
  ["list_suppliers", { limit: 50 }], ["list_purchase_orders", { limit: 50 }], ["list_purchase_orders", { status: "open" }], ["list_purchase_orders", { product: "RICE-25" }],
  ["show_purchase_order", { order_no: 5 }], ["show_purchase_order", { order_no: 7 }],
  ["open_reorder_form", {}], ["open_reorder_form", { supplier: "Indus Dairy" }], ["view_draft", {}],
  ["get_company_playbook", {}], ["get_company_settings", {}], ["list_my_companies", {}], ["list_company_members", {}],
];
const everythingRead = async (who: Claims) => {
  const answers: Record<string, string> = {};
  for (const [name, args] of READS) {
    const r = await callTool(who, name, args);
    expect(r.isError, `${name}: ${r.content[0].text}`).toBeFalsy();
    answers[`${name} ${JSON.stringify(args)}`] = unmark(JSON.stringify([r.content, r.structuredContent]));
  }
  return answers;
};

// Changes the other company's data heavily: names, costs, stock, orders, settings. All of it carries the word POISON.
async function poison(org: string): Promise<void> {
  const run = (sql: string) => asCompany(world.shared.query, org, sql, [org]);
  await run("update public.products set name = 'POISON ' || name, reorder_point = 9000, reorder_quantity = 77777 where org_id = $1");
  await run("update public.suppliers set contact = 'POISON', note = 'POISON', minimum_order = 88888, delivery_days = 99 where org_id = $1");
  await run("update public.supplier_products set unit_cost = 66666 where org_id = $1");
  await run("insert into public.stock_movements (org_id, product_id, change, reason, note, user_id) select $1, id, 55555, 'returned_by_customer', 'POISON', 'u-erin' from public.products where org_id = $1");
  await run("insert into public.stock_movements (org_id, product_id, change, reason, note, user_id) select $1, id, -44, 'sold', 'POISON', 'u-erin' from public.products where org_id = $1");
  await run("insert into public.stock_movements (org_id, product_id, change, reason, note, user_id, at, paid_total, normal_unit_cost) select $1, id, 7, 'urgent_purchase', 'POISON', 'u-erin', '2026-12-16T12:00+05', 98765, 1 from public.products where org_id = $1");
  await run("update public.purchase_orders set note = 'POISON', status = 'waiting_approval', approved_by = null, approved_at = null, sent_by = null, sent_at = null where org_id = $1 and status in ('approved', 'sent')");
  await run("insert into public.purchase_orders (org_id, order_no, supplier_id, status, note, created_by) select $1, 900, min(id), 'waiting_approval', 'POISON', 'u-erin' from public.suppliers where org_id = $1");
  await run("insert into public.purchase_order_lines (org_id, order_no, product_id, quantity, unit_cost) select $1, 900, min(id), 33333, 5 from public.products where org_id = $1");
  await run("update public.company_settings set currency = 'XTS', approval_limit = 1, time_zone = 'Pacific/Auckland' where org_id = $1");
  await run("update public.company_playbooks set reorder_rules = '{POISON}', monthly_spending_target = 1 where org_id = $1");
}

describe("THE MATRIX: everything one company can read, while another company changes everything", () => {
  it("the list above has every tool that reads", () => {
    const reading = Object.entries(TOOL_RULES).filter(([, r]) => r.scope === "stock:read").map(([name]) => name);
    // The log is tested in test/security/audit-and-secrets.spec.ts: it grows with every call, so it cannot be compared here.
    expect([...new Set(READS.map(([name]) => name))].sort()).toEqual([...reading, "list_company_members"].sort());
  });

  // First as the Worker's role. Then as a role that skips row-level security, so only each query's own
  // "where org_id = $1" keeps the companies apart: a forgotten filter fails there.
  it.each([["the server's role", false], ["row-level security bypassed (the queries alone)", true]])("not one answer moves, as %s", async (_name, bypass) => {
    if (bypass) {
      const [me] = await world.shared.query("select rolbypassrls or rolsuper as bypass from pg_roles where rolname = current_user");
      expect(me.bypass, "this check needs an owner that bypasses row-level security (Neon's owner does)").toBe(true);
      settings.DEV_DATABASE_URL = ownerUrl();
    }
    try {
      const before = await everythingRead(alice);
      await poison(E);
      expect(JSON.stringify(await everythingRead(erin))).toContain("POISON"); // the poison works
      const after = await everythingRead(alice);
      expect(after).toEqual(before);
      expect(JSON.stringify(after)).not.toMatch(/POISON|\[E\]|\[B\]/);
    } finally {
      settings.DEV_DATABASE_URL = connectorUrl;
    }
  });

  it.each([["the server's role", false], ["row-level security bypassed (the queries alone)", true]])("and no write reaches the other company, as %s", async (_name, bypass) => {
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    const picture = async (org: string) => {
      const out: unknown[] = [];
      for (const t of ["products", "suppliers", "supplier_products", "stock_movements", "purchase_orders", "purchase_order_lines", "company_settings", "company_playbooks"]) {
        out.push(await asCompany(world.shared.query, org, `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as h, count(*)::int as n from public.${t} t where org_id = $1`, [org]));
      }
      return JSON.stringify(out);
    };
    try {
      const before = await picture(E); // E has the same SKUs, supplier names and order numbers as A
      const done = async (name: string, args: Record<string, unknown>) => {
        const r = await callTool(alice, name, args);
        expect(r.isError, `${name}: ${r.content[0].text}`).toBeFalsy();
      };
      await done("record_stock_movement", { product: "RICE-25", reason: "sold", quantity: 1 });
      await done("record_stock_movement", { product: "OIL-5", reason: "count_correction", counted: 3 });
      await done("save_product", { sku: "TEA-1", name: "Green Tea", reorder_point: 5, supplier: "Lucky Traders", unit_cost: 9 });
      await done("save_supplier", { name: "Lucky Traders", minimum_order: 1, note: "changed" });
      await done("approve_purchase_order", { order_no: 7 });
      await done("mark_order_sent", { order_no: 6 });
      await done("receive_delivery", { order_no: 5 });
      await done("cancel_purchase_order", { order_no: 6, reason: "test" });
      await done("add_to_draft", { supplier: "Indus Dairy", items: [{ product: "MILK-1", quantity: 20 }] });
      await done("submit_draft", {});
      await done("update_company_settings", { currency: "EUR" });
      await done("update_company_playbook", { cover_days: 3 });
      expect(await picture(E)).toBe(before);
    } finally {
      settings.DEV_DATABASE_URL = connectorUrl;
    }
  });
});

describe("a query with its WHERE clause removed", () => {
  it("still returns only the signed-in company's rows (row-level security is the second lock)", async () => {
    for (const org of [A, E]) {
      await forTenant({ env, orgId: org }, async (q) => {
        for (const t of ["products", "suppliers", "supplier_products", "stock_movements", "purchase_orders", "purchase_order_lines", "company_settings", "company_playbooks"]) {
          expect(await q(`select distinct org_id from public.${t}`), `${org} ${t}`).toEqual([{ org_id: org }]);
        }
      });
    }
  });

  it("cannot write a row of another company, and without a company there are no rows at all", async () => {
    await expect(asCompany(world.app.query, A, "insert into public.suppliers (org_id, name, delivery_days) values ('test-e', 'x', 1)")).rejects.toThrow(/row-level security/);
    expect(await asCompany(world.app.query, A, "update public.products set name = 'x' where org_id = 'test-e' returning 1")).toEqual([]);
    expect(await world.app.query("select 1 from public.products")).toEqual([]);
  });
});

describe("the doors a tool could be tricked through", () => {
  const FORBIDDEN_NAMES = ["org", "orgid", "organization", "organizationid", "company", "companyid", "tenant", "tenantid", "user", "userid", "account", "accountid"];
  const names = (schema: unknown, out: string[] = []): string[] => {
    if (Array.isArray(schema)) schema.forEach((s) => names(s, out));
    else if (schema && typeof schema === "object") {
      for (const [k, v] of Object.entries(schema)) {
        if (k === "properties" && v && typeof v === "object") out.push(...Object.keys(v));
        names(v, out);
      }
    }
    return out;
  };

  it("no tool accepts a company or a user id as input, and there is no tool to switch", async () => {
    const tools = (await call(alice, "tools/list", {})).body.result.tools as { name: string; inputSchema: unknown }[];
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(TOOL_RULES).sort());
    for (const tool of tools) {
      for (const name of names(tool.inputSchema)) expect(FORBIDDEN_NAMES, `${tool.name}.${name}`).not.toContain(name.toLowerCase().replace(/[_-]/g, ""));
    }
  });

  it("company ids smuggled into tool arguments change nothing", async () => {
    const own = await callTool(alice, "show_stock", { limit: 50 });
    const smuggled = await callTool(alice, "show_stock", { limit: 50, org_id: E, orgId: E, organization_id: E, company_id: E, tenant: E, user_id: "u-erin" });
    expect(smuggled.structuredContent).toEqual(own.structuredContent);
    // Tools that WRITE refuse unknown arguments outright.
    const writes: [string, Record<string, unknown>][] = [
      ["update_company_settings", { currency: "EUR", org_id: E }], ["invite_member", { email: "x@example.com", org_id: E }], ["remove_member", { email: "u-erin@example.com", org_id: E }],
      ["record_stock_movement", { product: "RICE-25", reason: "sold", quantity: 1, org_id: E }], ["approve_purchase_order", { order_no: 7, org_id: E }],
      ["add_to_draft", { items: [{ product: "RICE-25", quantity: 1 }], user_id: "u-erin" }], ["submit_draft", { user_id: "u-erin" }], ["clear_draft", { org_id: E }],
    ];
    for (const [name, args] of writes) {
      const { body } = await call(alice, "tools/call", { name, arguments: args });
      expect(Boolean(body.error) || body.result?.isError === true, `${name} accepted a company id`).toBe(true);
      expect(JSON.stringify(body)).not.toContain("CONFIRMATION NEEDED");
    }
    expect(await stockOf(world, "RICE-25", E)).toBe(await stockOf(world, "RICE-25", A));
  });

  it("another company's order number is only a number that does not exist", async () => {
    await asCompany(world.shared.query, E, "insert into public.purchase_orders (org_id, order_no, supplier_id, status, created_by) select 'test-e', 900, min(id), 'waiting_approval', 'u-erin' from public.suppliers where org_id = 'test-e'");
    for (const name of ["show_purchase_order", "approve_purchase_order", "mark_order_sent", "receive_delivery"]) {
      expect((await callTool(alice, name, { order_no: 900 })).content[0].text, name).toContain("There is no purchase order #900");
    }
    expect((await callTool(alice, "cancel_purchase_order", { order_no: 900, reason: "x" })).content[0].text).toContain("There is no purchase order #900");
    expect(await countOrders(world, E)).toBe(8);
  });

  it("no resource or prompt exposes company data", async () => {
    // The screens are the only resources, and test/screens.spec.ts proves that each is the same file for every company.
    const listed = (await call(alice, "resources/list", {})).body.result.resources as { uri: string }[];
    expect(listed.map((r) => r.uri).sort()).toEqual(["dashboard", "purchase-order", "reorder-form", "stock-table"].map((n) => `ui://stockroom/${n}.html`));
    const templates = (await call(alice, "resources/templates/list", {})).body.result.resourceTemplates as { uriTemplate: string }[];
    expect(templates.map((t) => t.uriTemplate)).toEqual(["skill://{+path}"]); // test/tenancy/skills.spec.ts proves who gets which
    const prompts = (await call(alice, "prompts/list", {})).body;
    expect(Boolean(prompts.error) || prompts.result.prompts.length === 0).toBe(true);
    for (const uri of [`stock://${E}/1`, `company://${E}/settings`, "file:///etc/passwd"]) expect(Boolean((await call(alice, "resources/read", { uri })).body.error), uri).toBe(true);
  });

  it("a token for a company you are not in is refused, whoever you are", async () => {
    for (const claims of [{ ...alice, org_id: E }, { ...erin, org_id: A }, { ...bob, org_id: "test-a:settings" }, { sub: "u-alice" }]) {
      const { status, body } = await call(claims, "tools/list", {});
      expect(status, JSON.stringify(claims)).toBe(403);
      expect(JSON.stringify(body)).not.toContain(TAG[E]);
    }
  });
});

it("one person in two companies: each token sees only its own, and removal from one leaves the other", async () => {
  for (const [who, tag] of [[zoeInA, TAG[A]], [zoeInE, TAG[E]]] as const) {
    const seen = await productsSeenBy(who);
    expect(seen).toHaveLength(12);
    for (const name of seen) expect(name).toContain(tag);
  }
  const list = await callTool(zoeInA, "list_my_companies");
  expect(list.structuredContent!.companies).toEqual([
    { name: "Company A", role: "member", this_connection: true }, { name: "Company E", role: "member", this_connection: false },
  ]);
  await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind("u-zoe", E).run();
  expect((await call(zoeInE, "tools/list", {})).status).toBe(403); // the old E token is dead
  expect((await call(zoeInA, "tools/list", {})).status).toBe(200); // A is untouched
});
