// The dashboard: the blocks that were asked for, in that order, with the right numbers, for this company and this user.
// The periods here are over, so the answers do not change with the date of the test run.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import cases from "../verification/cases.json";
import { valueAt } from "../verification/match.mjs";
import { removeCompany, seedCompany } from "../src/seed";
import { BLOCKS } from "../src/shapes";
import { alice, bob, call, callTool, carol, dave, setupAuthDb, type Claims } from "./helpers";
import { asCompany, openDb, ownerUrl } from "./helpers.db";

let owner: Awaited<ReturnType<typeof openDb>>;
const inA = (sql: string, params: unknown[] = []) => asCompany(owner.query, "test-a", sql, params);
const Q3 = { from_date: "2026-07-01", to_date: "2026-09-30" };
const bindings = env as unknown as { ORDER_IMPORTS: Queue };
const realQueue = bindings.ORDER_IMPORTS;

beforeAll(async () => {
  await setupAuthDb();
  owner = await openDb(ownerUrl());
  bindings.ORDER_IMPORTS = { sendBatch: async () => {} } as unknown as Queue; // an import then stays "running"
});
beforeEach(async () => {
  for (const org of ["test-a", "test-b"]) await seedCompany(owner.query, org);
  await inA("delete from public.company_playbooks where org_id = 'test-a'");
});
afterAll(async () => {
  bindings.ORDER_IMPORTS = realQueue;
  await inA("delete from public.company_playbooks where org_id = 'test-a'");
  for (const org of ["test-a", "test-b"]) await removeCompany(owner.query, org);
});

const show = async (who: Claims, blocks: string[], period: Record<string, unknown> = {}) => {
  const r = await callTool(who, "show_dashboard", { blocks, ...period });
  expect(r.isError, r.content[0].text).toBeFalsy();
  return r;
};
const blocksOf = async (...args: Parameters<typeof show>) => (await show(...args)).structuredContent!.blocks as Record<string, any>[];

describe("the input", () => {
  const refused = async (args: Record<string, unknown>) => {
    const { body } = await call(alice, "tools/call", { name: "show_dashboard", arguments: args });
    expect(body.error !== undefined || body.result?.isError === true, JSON.stringify(args)).toBe(true);
    return JSON.stringify(body);
  };

  it("only approved blocks: another name is refused, and the answer names the real ones", async () => {
    const answer = await refused({ blocks: ["pie_chart"], period: "last_month" });
    for (const name of BLOCKS) expect(answer).toContain(name);
    for (const blocks of [["<div>hello</div>"], [], ["kpis", "kpis"], ["kpis", "trend", "orders", "draft", "import"]]) await refused({ blocks, period: "last_month" });
  });

  it("no field for HTML, a number, a title or a company", async () => {
    for (const extra of [{ html: "<b>x</b>" }, { title: "x" }, { revenue: 5 }, { org_id: "test-b" }]) await refused({ blocks: ["kpis"], ...Q3, ...extra });
  });

  it("a period or two dates in order, not both and not half", async () => {
    await refused({ blocks: ["kpis"], period: "last_month", ...Q3 });
    await refused({ blocks: ["kpis"], from_date: Q3.from_date });
    await refused({ blocks: ["kpis"], from_date: Q3.to_date, to_date: Q3.from_date });
    expect(await refused({ blocks: ["draft", "kpis"] })).toContain("last_quarter");
  });
});

describe("the figures", () => {
  it("are the ones of get_sales_summary, for the period and the one before", async () => {
    const [kpis] = await blocksOf(bob, ["kpis"], Q3);
    const totals = async (period: object) => (await callTool(bob, "get_sales_summary", { group_by: "month", ...period })).structuredContent!.totals;
    const [now, before] = [await totals(Q3), await totals({ from_date: "2026-04-01", to_date: "2026-06-30" })];
    expect(now.orders).toBeGreaterThan(0);
    for (const name of ["revenue", "orders", "units"]) {
      expect(kpis[name]).toEqual({ value: now[name], before: before[name], change_percent: Math.round(((now[name] - before[name]) / before[name]) * 1000) / 10 });
    }
    expect(kpis.average_order.value).toBeCloseTo(now.revenue / now.orders, 2);
    expect(kpis).toMatchObject({ revenue_target: null, order_target: null, month_estimate: null });
  });

  it("a target counts once for each month, and not for loose days", async () => {
    await callTool(alice, "update_company_playbook", { monthly_revenue_target: 500_000, monthly_order_target: 20 });
    const [kpis] = await blocksOf(bob, ["kpis"], Q3);
    expect(kpis.revenue_target).toEqual({ value: 1_500_000, reached_percent: Math.round((kpis.revenue.value / 1_500_000) * 1000) / 10 });
    expect(kpis.order_target.value).toBe(60);
    expect((await blocksOf(bob, ["kpis"], { from_date: "2026-07-01", to_date: "2026-07-10" }))[0].revenue_target).toBeNull();
    // Company B has no target, and does not get A's.
    expect((await blocksOf(carol, ["kpis"], Q3))[0].revenue_target).toBeNull();
  });

  it("nothing sold: zeros, and no made-up percentage or average", async () => {
    const [kpis, trend, ranking, orders] = await blocksOf(bob, ["kpis", "trend", "ranking_by_city", "orders"], { from_date: "2011-03-01", to_date: "2011-03-31" });
    expect(kpis.revenue).toEqual({ value: 0, before: 0, change_percent: null });
    expect(kpis.average_order).toEqual({ value: null, before: null, change_percent: null });
    expect(trend.months).toHaveLength(6);
    expect(ranking.rows).toEqual([]);
    expect(orders).toMatchObject({ matching_orders: 0, rows: [] });
  });

  it("the running month has an estimate, and it is worked out from the days so far", async () => {
    const today = new Date().toISOString().slice(0, 10);
    await inA("insert into public.orders (org_id, id, customer_id, order_date) values ('test-a', 9000, 1, $1)", [today]);
    await inA("insert into public.order_items (org_id, order_id, product_id, quantity, unit_price) values ('test-a', 9000, 1, 1, 310)");
    const r = await show(bob, ["kpis"], { period: "this_month" });
    const { blocks: [kpis], period } = r.structuredContent!;
    expect(period).toMatchObject({ in_progress: true, to_date: today, later: null });
    const [so, all] = [Number(today.slice(8)), new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate()];
    expect(kpis.month_estimate).toBeCloseTo((kpis.revenue.value / so) * all, 1);
    expect(r.content[0].text).toContain("ESTIMATE");
  });
});

describe("the blocks", () => {
  it("come in the order that was asked for, each with its own data", async () => {
    const all = await blocksOf(bob, ["ranking_by_customer", "orders", "trend", "ranking_by_product"], Q3);
    expect(all.map((b) => b.show)).toEqual(["ranking_by_customer", "orders", "trend", "ranking_by_product"]);
    const [customers, orders, trend, products] = all;
    for (const [block, group_by] of [[customers, "customer"], [products, "product"]] as const) {
      expect(block.rows).toEqual((await callTool(bob, "get_sales_summary", { group_by, limit: 5, ...Q3 })).structuredContent!.rows);
      expect(block.more).toBe(true);
    }
    expect(orders.rows).toHaveLength(10);
    expect(orders.matching_orders).toBeGreaterThan(10);
    expect(trend.months.map((m: any) => `${m.label}${m.in_period ? "*" : ""}`)).toEqual(["2026-04", "2026-05", "2026-06", "2026-07*", "2026-08*", "2026-09*"]);
  });

  it("city and category add up to the whole", async () => {
    const [kpis, cities, categories] = await blocksOf(bob, ["kpis", "ranking_by_city", "ranking_by_category"], { from_date: "2026-01-01", to_date: "2026-11-30" });
    const sum = (rows: { revenue: number }[]) => rows.reduce((n, r) => n + r.revenue, 0);
    expect(categories.more).toBe(false);
    expect(sum(categories.rows)).toBeCloseTo(kpis.revenue.value, 1);
    const every = (await callTool(bob, "get_sales_summary", { group_by: "city", limit: 24, from_date: "2026-01-01", to_date: "2026-11-30" })).structuredContent!;
    expect(sum(every.rows)).toBeCloseTo(kpis.revenue.value, 1);
    expect(cities.rows).toEqual(every.rows.slice(0, 5));
  });

  it("send totals and not every order, also for a whole year", async () => {
    const r = await show(bob, ["kpis", "trend", "ranking_by_product", "orders"], { from_date: "2026-01-01", to_date: "2026-12-31" });
    expect(JSON.stringify(r.structuredContent).length).toBeLessThan(6000);
  });
});

describe("what belongs to one person", () => {
  it("the draft is the caller's own", async () => {
    await callTool(bob, "add_to_draft", { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 2 }] });
    const [mine] = await blocksOf(bob, ["draft"]);
    expect(mine.draft).toMatchObject({ has_draft: true, customer: "Ayesha Khan", total: 840, problems: [] });
    // A colleague, the company's admin and another company.
    for (const who of [dave, alice, carol]) expect((await blocksOf(who, ["draft"]))[0].draft.has_draft).toBe(false);
  });

  it("the import is the caller's own", async () => {
    const csv = "customer_email,order_date,product,quantity\nayesha.khan@example.com,2025-01-05,Stapler,1";
    expect((await callTool(alice, "bulk_import_orders", { csv })).isError).toBeFalsy();
    const r = await show(alice, ["import"]);
    expect(r.structuredContent).toMatchObject({ period: null, blocks: [{ show: "import", import: { state: "running", rows_total: 1, rows_done: 0 } }] });
    for (const who of [bob, carol]) expect((await blocksOf(who, ["import"]))[0].import).toBeNull();
  });

  it("the report follows get_report_status: its owner and an admin, and everybody once it is published", async () => {
    const id = crypto.randomUUID();
    const summary = { totals: { orders: 1, units: 2, revenue: 3 }, by_month: [], top_products: [], top_customers: [], products_total: 0, customers_total: 0 };
    await inA(
      `insert into public.reports (org_id, id, created_by, first_day, last_day, state, orders_total, orders_read, summary, ended_reason)
       values ('test-a', $1, 'u-bob', '2026-01-01', '2026-12-31', 'refused', 1, 1, $2, 'Not approved.')`, [id, JSON.stringify(summary)],
    );
    const seen = async (who: Claims) => (await blocksOf(who, ["report"]))[0].report;
    for (const who of [bob, alice]) expect(await seen(who)).toMatchObject({ report_id: id, year: 2026, state: "refused", totals: { orders: 1, units: 2, revenue: 3 } });
    for (const who of [dave, carol]) expect(await seen(who)).toBeNull();
    await inA("update public.reports set state = 'published', approved_by = 'u-alice', published_at = now(), ended_reason = null where org_id = 'test-a' and id = $1", [id]);
    expect(await seen(dave)).toMatchObject({ state: "published" });
    expect(await seen(carol)).toBeNull();
  });
});

it("every oracle question about the dashboard finds its value in the answer", async () => {
  // Not whether the value is right: npm run oracle asks the live server that. A wrong path would only show up there.
  for (const c of cases.filter((one) => one.tool === "show_dashboard")) {
    const r = await callTool(c.user === "a" ? alice : carol, c.tool, c.arguments);
    expect(r.isError, c.question).toBeFalsy();
    expect(valueAt(r.structuredContent, c.value), c.question).toSatisfy((v) => typeof v === "number" || Array.isArray(v));
  }
});
