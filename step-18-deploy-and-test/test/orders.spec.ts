import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeCompany, seedCompany } from "../src/seed";
import { alice, call, callTool, setupAuthDb } from "./helpers";
import { asCompany, openDb, ownerUrl } from "./helpers.db";

let owner: Awaited<ReturnType<typeof openDb>>;
const orderCount = async () =>
  Number((await asCompany(owner.query, "test-a", "select count(*)::int as n from public.orders where org_id = 'test-a'"))[0].n);

beforeAll(async () => {
  await setupAuthDb();
  owner = await openDb(ownerUrl());
  await seedCompany(owner.query, "test-a");
});

afterAll(async () => {
  await removeCompany(owner.query, "test-a");
  await owner.end();
});

const email = "ayesha.khan@example.com";

describe("list_orders", () => {
  it("pages through every order once, newest first", async () => {
    const seen: number[] = [];
    const dates: string[] = [];
    let cursor: string | undefined;
    do {
      const r = await callTool(alice, "list_orders", { limit: 50, cursor });
      for (const o of r.structuredContent!.orders) {
        seen.push(o.order_id);
        dates.push(o.order_date);
      }
      cursor = r.structuredContent!.next_cursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(250);
    expect(new Set(seen).size).toBe(250);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it("filters by date range, customer and product", async () => {
    const r = await callTool(alice, "list_orders", {
      from_date: "2026-03-01", to_date: "2026-05-31", customer: "ayesha", product: "note",
    });
    for (const o of r.structuredContent!.orders) {
      expect(o.order_date >= "2026-03-01" && o.order_date <= "2026-05-31").toBe(true);
      expect(o.customer).toBe("Ayesha Khan");
      expect(o.items.some((i: { product: string }) => /note/i.test(i.product))).toBe(true);
    }
    const all = await callTool(alice, "list_orders", { customer: "%" });
    expect(all.structuredContent!.matching_orders).toBe(0); // % is not a wildcard
  });

  it("explains a bad cursor", async () => {
    const r = await callTool(alice, "list_orders", { cursor: "nonsense" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("without a cursor");
  });
});

describe("get_sales_summary", () => {
  it("adds up to the same totals by month, product and customer", async () => {
    const totals = [];
    for (const group_by of ["month", "product", "customer"]) {
      const r = await callTool(alice, "get_sales_summary", { group_by, limit: 24 });
      const { rows, totals: t, truncated } = r.structuredContent!;
      expect(truncated).toBe(false);
      const sum = rows.reduce((s: number, x: { revenue: number }) => s + x.revenue, 0);
      expect(Math.abs(sum - t.revenue)).toBeLessThan(0.01);
      totals.push(t.revenue);
    }
    expect(new Set(totals).size).toBe(1);
  });

  it("says when rows were cut off", async () => {
    const r = await callTool(alice, "get_sales_summary", { group_by: "month", limit: 2 });
    expect(r.structuredContent!.rows).toHaveLength(2);
    expect(r.structuredContent!.truncated).toBe(true);
  });
});

describe("create_order", () => {
  it("saves the order with catalog prices", async () => {
    const before = await orderCount();
    const r = await callTool(alice, "create_order", {
      customer_email: email,
      order_date: "2026-12-01",
      items: [{ product: "desk lamp", quantity: 2 }, { product: "Stapler", quantity: 1 }],
    });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent!.order.total).toBe(5220);
    expect(await orderCount()).toBe(before + 1);
  });

  it("saves nothing when any line is wrong", async () => {
    const before = await orderCount();
    for (const items of [
      [{ product: "Stapler", quantity: 1 }, { product: "Nothing", quantity: 1 }],
      [{ product: "Stapler", quantity: 1 }, { product: "stapler", quantity: 1 }],
    ]) {
      expect((await callTool(alice, "create_order", { customer_email: email, items })).isError).toBe(true);
    }
    expect(await orderCount()).toBe(before);
  });

  it("rolls the order back when a later write fails inside the database", async () => {
    const before = await orderCount();
    // A quantity the column cannot hold gets past a direct call only if validation is wrong,
    // so break the second write another way: take away the right to insert lines.
    await owner.query("revoke insert on public.order_items from stockroom_app");
    try {
      const r = await callTool(alice, "create_order", { customer_email: email, items: [{ product: "Stapler", quantity: 1 }] });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toBe("The database request failed. Nothing was changed. Try again.");
    } finally {
      await owner.query("grant insert on public.order_items to stockroom_app");
    }
    expect(await orderCount()).toBe(before);
  });

  it("refuses bad input, including a price or a company id", async () => {
    const good = { customer_email: email, items: [{ product: "Stapler", quantity: 1 }] };
    for (const args of [
      { ...good, items: [] },
      { ...good, items: [{ product: "Stapler", quantity: 0 }] },
      { ...good, items: [{ product: "Stapler", quantity: 1, unit_price: 1 }] },
      { ...good, org_id: "test-b" },
      { ...good, order_date: "2026-02-30" },
    ]) {
      const { body } = await call(alice, "tools/call", { name: "create_order", arguments: args });
      expect(body.error !== undefined || body.result?.isError === true, JSON.stringify(args)).toBe(true);
    }
  });
});
