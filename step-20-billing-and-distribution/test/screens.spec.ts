// Step 9: every screen is linked, self-contained, free of company data, and fed only with the
// signed-in company's rows. How the pages LOOK is checked with `npm run preview:widgets`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeCompany, seedCompany } from "../src/seed";
import { axisTicks, monthBars } from "../widgets/library/chart-data";
import { alice, bob, call, callTool, carol, setupAuthDb } from "./helpers";
import { asCompany, openDb, ownerUrl } from "./helpers.db";

let owner: Awaited<ReturnType<typeof openDb>>;

beforeAll(async () => {
  await setupAuthDb();
  owner = await openDb(ownerUrl());
  await seedCompany(owner.query, "test-a");
  await seedCompany(owner.query, "test-b");
  const run = (org: string, sql: string) => asCompany(owner.query, org, sql);
  await run("test-a", "insert into public.customers (org_id, id, name, email, city) values ('test-a', 950, 'Only A', 'only@a.example', 'x')");
  await run("test-a", "insert into public.products (org_id, id, category_id, name, list_price) values ('test-a', 950, 1, 'A Secret', 9)");
});
afterAll(async () => {
  await removeCompany(owner.query, "test-a");
  await removeCompany(owner.query, "test-b");
});

type Listed = { name: string; _meta?: { ui?: { resourceUri?: string } } };
const LINKS: Record<string, string> = {
  show_dashboard: "ui://stockroom/dashboard.html",
  list_orders: "ui://stockroom/orders-table.html",
  get_sales_summary: "ui://stockroom/sales-chart.html",
  open_order_form: "ui://stockroom/order-form.html",
  get_my_plan: "ui://stockroom/my-plan.html",
  get_report_status: "ui://stockroom/task-status.html",
};
const read = async (who: typeof alice, uri: string) => (await call(who, "resources/read", { uri })).body.result.contents[0];

describe("the link from a tool to its screen", () => {
  it("five tools name a screen, and no other tool does", async () => {
    const tools = (await call(alice, "tools/list", {})).body.result.tools as Listed[];
    const linked = tools.filter((t) => t._meta?.ui?.resourceUri).map((t) => [t.name, t._meta!.ui!.resourceUri]);
    expect(Object.fromEntries(linked)).toEqual(LINKS);
  });

  it("every named screen exists, as an MCP Apps page that needs nothing from outside", async () => {
    const listed = (await call(alice, "resources/list", {})).body.result.resources as { uri: string }[];
    expect(listed.map((r) => r.uri).sort()).toEqual(Object.values(LINKS).sort());
    for (const uri of Object.values(LINKS)) {
      const page = await read(alice, uri);
      expect(page.mimeType).toBe("text/html;profile=mcp-app");
      expect(page.text).toContain('id="root"');
      expect(page.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=|@import/i);
    }
  });

  it("the page is the same for every company, so it can hold no company data", async () => {
    for (const uri of Object.values(LINKS)) expect((await read(carol, uri)).text).toBe((await read(alice, uri)).text);
  });

  it("gives a text answer for apps that show no screens", async () => {
    for (const [name, args] of [["list_orders", {}], ["get_sales_summary", { group_by: "month" }], ["open_order_form", {}]] as const) {
      const r = await callTool(alice, name, args);
      expect(r.content[0].text.length, name).toBeGreaterThan(40);
      expect(r.structuredContent!.currency, name).toBe("USD");
    }
  });
});

describe("open_order_form", () => {
  it("lists the company's own customers and products, and saves nothing", async () => {
    const before = (await callTool(alice, "list_orders", {})).structuredContent!.matching_orders;
    const a = (await callTool(bob, "open_order_form")).structuredContent!;
    expect(a.customers).toContainEqual({ name: "Only A", email: "only@a.example" });
    expect(a.products).toContainEqual({ name: "A Secret", list_price: 9 });
    expect((await callTool(alice, "list_orders", {})).structuredContent!.matching_orders).toBe(before);
  });

  it("another company's customer and product are simply not found", async () => {
    const asked = { customer_email: "only@a.example", items: [{ product: "A Secret", quantity: 1 }] };
    const r = await callTool(carol, "open_order_form", asked);
    const b = r.structuredContent!;
    expect(b.prefill).toEqual({ customer_email: null, items: [] });
    expect(b.not_found).toEqual(["only@a.example", "A Secret"]);
    expect(JSON.stringify([b.customers, b.products])).not.toMatch(/Only A|only@a|A Secret/);
  });

  it("fills in what the user said, ignoring case, with one line per product", async () => {
    const r = await callTool(alice, "open_order_form", {
      customer_email: "AYESHA.KHAN@example.com",
      items: [{ product: "desk lamp", quantity: 2 }, { product: "Desk Lamp", quantity: 1 }, { product: "Hover Chair", quantity: 1 }],
    });
    expect(r.structuredContent!.prefill).toEqual({
      customer_email: "ayesha.khan@example.com", items: [{ product: "Desk Lamp", quantity: 3 }],
    });
    expect(r.structuredContent!.not_found).toEqual(["Hover Chair"]);
  });

  it("the form's own call is checked like any other: company B cannot order for A's customer", async () => {
    const r = await callTool(carol, "create_order", { customer_email: "only@a.example", items: [{ product: "Stapler", quantity: 1 }] });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Customer not found");
  });
});

describe("chart data", () => {
  const bar = (label: string) => ({ label, orders: 1, units: 1, revenue: 10 });
  it("puts months in time order and shows a month without sales as zero", () => {
    const bars = monthBars([bar("2026-02"), bar("2025-11")]);
    expect(bars.map((b) => `${b.label}:${b.revenue}`)).toEqual(["2025-11:10", "2025-12:0", "2026-01:0", "2026-02:10"]);
    expect(monthBars([])).toEqual([]);
  });
  it("covers the tallest bar with a few round steps", () => {
    expect(axisTicks(143_000)).toEqual([0, 50_000, 100_000, 150_000]);
    expect(axisTicks(3)).toEqual([0, 1, 2, 3]);
    expect(axisTicks(0)).toEqual([0, 1]);
  });
});
