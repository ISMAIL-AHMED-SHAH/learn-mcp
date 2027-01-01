// The stock: the arithmetic, the lock, the table, the movements and the dashboard.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { periodOf } from "../src/dashboard";
import { removeCompany, SAMPLES } from "../src/seed";
import { alice, bob, call, callModern, callTool, type Claims } from "./helpers";
import { asCompany } from "./helpers.db";
import { A, B, freshData, setupTenancyAuth, setupTenancyData, stockOf, teardownTenancyData, type World } from "./tenancy/world";

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));
beforeEach(() => freshData(world));
const record = (who: Claims, product: string, reason: string, how: Record<string, unknown>) => callTool(who, "record_stock_movement", { product, reason, ...how });
const text = async (r: ReturnType<typeof callTool>) => (await r).content[0].text;

describe("the sample data", () => {
  it.each([["grocery", A], ["hardware", B]] as const)("%s: no product was ever below zero, and something is running low", async (name, org) => {
    const rows = await asCompany(world.shared.query, org, `select p.sku, min(m.running)::int as lowest from (select product_id, sum(change) over (partition by product_id order by at, id) as running
      from public.stock_movements where org_id = $1) m join public.products p on p.org_id = $1 and p.id = m.product_id group by p.sku`, [org]);
    expect(rows).toHaveLength(SAMPLES[name].products.length);
    for (const r of rows) expect(r.lowest, `${name} ${r.sku}`).toBeGreaterThanOrEqual(0);
    const low = (await callTool(org === A ? alice : { sub: "u-carol", org_id: B, azp: "x" }, "show_stock", { show: "running_low" })).structuredContent!;
    expect(low.matching_products).toBeGreaterThan(1);
    expect(low.matching_products).toBeLessThan(SAMPLES[name].products.length);
  });
});

// The client could not tell in the demo whether something was saved.
it("old and new apps are told to say after a change what was saved", async () => {
  const modern = (await callModern(bob, "server/discover", {})).body.result;
  const older = (await call(bob, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "tests", version: "1" } })).body.result;
  for (const { instructions } of [modern, older]) expect(instructions).toContain("what was saved");
});

describe("recording a change", () => {
  it("the server knows the direction of each reason, and staff may record", async () => {
    const start = await stockOf(world, "SUGAR-50");
    for (const [reason, quantity] of [["sold", 2], ["damaged", 1], ["returned_by_customer", 3], ["returned_to_supplier", 1]] as const) {
      expect((await record(bob, "sugar-50", reason, { quantity })).isError, reason).toBeFalsy();
    }
    expect(await stockOf(world, "SUGAR-50")).toBe(start - 2 - 1 + 3 - 1);
  });

  it("exactly at the reorder point is already low, in the answer and in the table", async () => {
    for (const [counted, status] of [[11, "ok"], [10, "low"], [0, "out"]] as const) {
      expect((await record(bob, "SUGAR-50", "count_correction", { counted })).structuredContent).toMatchObject({ reorder_point: 10, status });
      const { products, running_low } = (await callTool(bob, "show_stock", { search: "SUGAR-50" })).structuredContent!;
      expect([products[0].status, running_low]).toEqual([status, status === "ok" ? 0 : 1]);
    }
  });

  it("an urgent purchase adds stock and keeps what it cost more, also after the usual cost changes", async () => {
    const start = await stockOf(world, "MILK-1");
    const buying = async () => (await callTool(alice, "show_inventory_dashboard", { blocks: ["urgent_buying"], period: "this_month" })).structuredContent!.blocks[0];
    const before = await buying();
    const r = await record(bob, "MILK-1", "urgent_purchase", { quantity: 10, paid_total: 3000.1 });
    expect(r.structuredContent).toMatchObject({ change: 10, in_stock: start + 10, paid_more: 350.1 }); // 3,000.10 - 10 x 265
    await asCompany(world.shared.query, A, "update public.supplier_products set unit_cost = 1 where org_id = $1", [A]);
    const after = await buying();
    expect(after.purchases).toBe(before.purchases + 1);
    expect(after.paid).toBeCloseTo(before.paid + 3000.1, 2);
    expect(after.paid_more).toBeCloseTo(before.paid_more + 350.1, 2);
    const [last] = (await callTool(alice, "list_stock_movements", { reason: "urgent_purchase", limit: 1 })).structuredContent!.movements;
    expect(last).toMatchObject({ sku: "MILK-1", paid_total: 3000.1, by: "Bob" });
  });

  it("an urgent purchase of a product without a usual supplier is counted, but not compared", async () => {
    await asCompany(world.shared.query, A, "delete from public.supplier_products where org_id = $1 and product_id = (select id from public.products where org_id = $1 and sku = 'SALT-1')", [A]);
    expect((await record(bob, "SALT-1", "urgent_purchase", { quantity: 5, paid_total: 500 })).structuredContent!.paid_more).toBeNull();
    const [b] = (await callTool(alice, "show_inventory_dashboard", { blocks: ["urgent_buying"], period: "this_month" })).structuredContent!.blocks;
    expect(b.not_compared).toBe(1);
  });

  it("a count sets the stock to what is there, and says so when nothing changes", async () => {
    const r = await record(bob, "Sugar 50 kg [A]", "count_correction", { counted: 5 });
    expect(r.structuredContent).toMatchObject({ sku: "SUGAR-50", in_stock: 5, status: "low" });
    expect(await stockOf(world, "SUGAR-50")).toBe(5);
    const movements = async () => (await callTool(bob, "list_stock_movements", { product: "SUGAR-50" })).structuredContent!.matching_movements;
    const before = await movements();
    await record(bob, "SUGAR-50", "count_correction", { counted: 5 });
    expect(await movements()).toBe(before);
    expect((await record(bob, "SUGAR-50", "count_correction", { counted: 0 })).structuredContent!.status).toBe("out");
  });

  it("never goes below zero, not even with 10 sales at the same moment", async () => {
    await record(alice, "OIL-5", "count_correction", { counted: 7 });
    const all = await Promise.all(Array.from({ length: 10 }, () => record(bob, "OIL-5", "sold", { quantity: 2 })));
    expect(all.filter((r) => !r.isError)).toHaveLength(3);
    expect(all.find((r) => r.isError)!.content[0].text).toMatch(/only|left|below zero/i);
    expect(await stockOf(world, "OIL-5")).toBe(1);
  });

  it("asks for the right number, and never guesses a product", async () => {
    for (const args of [{ reason: "sold" }, { reason: "sold", quantity: -2 }, { reason: "sold", quantity: 1.5 }, { reason: "count_correction", quantity: 2 }, { reason: "delivery", quantity: 2 }, { reason: "sold", quantity: 2, counted: 2 }, { reason: "urgent_purchase", quantity: 2 }, { reason: "sold", quantity: 2, paid_total: 5 }]) {
      const { body } = await call(alice, "tools/call", { name: "record_stock_movement", arguments: { product: "OIL-5", ...args } });
      expect(Boolean(body.error) || body.result.isError, JSON.stringify(args)).toBe(true);
    }
    expect(await text(record(alice, "Hover Oil", "sold", { quantity: 1 }))).toContain("Hover Oil");
    expect(await text(record(alice, "OIL", "sold", { quantity: 1 }))).toContain("Search for it with show_stock"); // a part of a name is not enough to change something
  });
});

describe("the table", () => {
  it("pages through every product once, and searches name, SKU and supplier", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Record<string, any> = (await callTool(bob, "show_stock", { limit: 5, ...(cursor ? { cursor } : {}) })).structuredContent!;
      expect(page.matching_products).toBe(12);
      seen.push(...page.products.map((p: { sku: string }) => p.sku));
      cursor = page.next_cursor;
    } while (cursor);
    expect(seen).toEqual(SAMPLES.grocery.products.map((p) => p[0]).sort());
    const found = async (args: Record<string, unknown>) => (await callTool(bob, "show_stock", args)).structuredContent!.products.map((p: { sku: string }) => p.sku);
    expect(await found({ search: "paper bag" })).toEqual(["BAG-L", "BAG-S"]);
    expect(await found({ search: "rice-25" })).toEqual(["RICE-25"]);
    expect(await found({ supplier: "dairy" })).toEqual(["BUTTER-200", "MILK-1"]);
    expect(await found({ search: "%" })).toEqual([]); // not a wildcard
  });

  it("stock, orders on the way and value are the sums of the rows", async () => {
    const [oil] = (await callTool(bob, "show_stock", { search: "OIL-5" })).structuredContent!.products;
    const n = await stockOf(world, "OIL-5");
    expect(oil).toMatchObject({ in_stock: n, on_order: 48, unit_cost: 2650, value: n * 2650, supplier: "Lucky Traders" });
  });

  it("half a name changes nothing, and the answer names the closest product", async () => {
    const before = await stockOf(world, "MILK-1");
    expect(await text(record(bob, "UHT milk", "sold", { quantity: 1 }))).toContain("by SKU: MILK-1.");
    expect(await stockOf(world, "MILK-1")).toBe(before);
    expect(await text(callTool(bob, "add_to_draft", { items: [{ product: "packing tape", quantity: 5 }] }))).toContain("by SKU: TAPE-48");
    expect(await text(record(bob, "100% %%% ___", "sold", { quantity: 1 }))).not.toContain("by SKU"); // not a wildcard
  });

  it("a company without any product says so, and a search without a hit does not", async () => {
    const words = () => text(callTool(bob, "show_stock", { search: "no such thing" }));
    expect(await words()).not.toContain("no products at all");
    await removeCompany(world.shared.query, A);
    expect(await words()).toContain("no products at all");
  });
});

describe("the movements", () => {
  it("net_change counts all pages, and the days are the company's own", async () => {
    const sold = (await callTool(bob, "list_stock_movements", { product: "TAPE-48", reason: "sold", from_date: "2026-11-01", to_date: "2026-11-30", limit: 2 })).structuredContent!;
    const [{ n }] = await asCompany(world.shared.query, A, `select sum(m.change)::int as n from public.stock_movements m join public.products p on p.org_id = m.org_id and p.id = m.product_id
      where m.org_id = $1 and p.sku = 'TAPE-48' and m.reason = 'sold' and (m.at at time zone 'Asia/Karachi')::date between '2026-11-01' and '2026-11-30'`, [A]);
    expect(sold.net_change).toBe(n);
    expect(sold.movements).toHaveLength(2);
    const next = (await callTool(bob, "list_stock_movements", { product: "TAPE-48", reason: "sold", from_date: "2026-11-01", to_date: "2026-11-30", limit: 50, cursor: sold.next_cursor })).structuredContent!;
    expect(next.movements).toHaveLength(sold.matching_movements - 2);
    expect(next.net_change).toBe(n);
  });

  it("says who did it", async () => {
    await record(bob, "RICE-25", "damaged", { quantity: 1, note: "Box fell" });
    expect((await callTool(alice, "list_stock_movements", { product: "RICE-25", limit: 1 })).structuredContent!.movements[0]).toMatchObject({ change: -1, reason: "damaged", note: "Box fell", by: "Bob" });
  });
});

describe("the dashboard", () => {
  it("draws the blocks that were asked for, in that order, and they agree with the tables", async () => {
    const blocks = ["open_orders", "kpis", "running_low", "value_by_supplier"];
    const r = (await callTool(alice, "show_inventory_dashboard", { blocks, from_date: "2026-11-01", to_date: "2026-11-30" })).structuredContent!;
    expect(r.blocks.map((b: { show: string }) => b.show)).toEqual(blocks);
    const by = Object.fromEntries(r.blocks.map((b: { show: string }) => [b.show, b]));
    const all = (await callTool(alice, "show_stock", { limit: 50 })).structuredContent!;
    const value = all.products.reduce((s: number, p: { value: number }) => s + p.value, 0);
    expect(by.kpis).toMatchObject({ products: 12, running_low: all.running_low, waiting_approval: 1, stock_value: value });
    expect(by.running_low.matching_products).toBe(all.running_low);
    expect(by.value_by_supplier.rows.reduce((s: number, x: { value: number }) => s + x.value, 0)).toBe(value);
    expect(by.open_orders.matching_orders).toBe(3);
    const sold = (await callTool(alice, "list_stock_movements", { reason: "sold", from_date: "2026-11-01", to_date: "2026-11-30" })).structuredContent!;
    expect(by.kpis.units_sold).toBe(-sold.net_change);
    expect(r.period.compared_with).toEqual({ from_date: "2026-10-02", to_date: "2026-10-31" });
  });

  it("refuses a block twice, five blocks, half a period and a turned one", async () => {
    for (const args of [{ blocks: ["kpis", "kpis"] }, { blocks: ["kpis", "running_low", "sold_by_month", "top_products", "draft"] }, { blocks: [] }, { blocks: ["kpis"], from_date: "2026-01-01" }, { blocks: ["kpis"], from_date: "2026-02-01", to_date: "2026-01-01" }]) {
      const { body } = await call(alice, "tools/call", { name: "show_inventory_dashboard", arguments: args });
      expect(Boolean(body.error) || body.result.isError, JSON.stringify(args)).toBe(true);
    }
  });

  it("works out the days on the server", () => {
    const p = periodOf("2026-03-01", "last_30_days");
    expect([p.from_date, p.to_date]).toEqual(["2026-01-31", "2026-03-01"]);
    expect(p.compared_with).toEqual({ from_date: "2026-01-01", to_date: "2026-01-30" });
  });
});
