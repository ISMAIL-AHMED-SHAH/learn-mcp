// A purchase order's life: who may do what, in which state, and once.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { forTenant, type DbEnv } from "../src/db";
import { FORM_PASS } from "../src/order-tools";
import { approveOrder, cancelOrder, markSent, receiveOrder } from "../src/orders";
import { alice, bob, callTool, carol, type Claims } from "./helpers";
import { A, countOrders, freshData, setupTenancyAuth, setupTenancyData, statusOf, stockOf, teardownTenancyData, type World } from "./tenancy/world";

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));
beforeEach(() => freshData(world));
const say = async (who: Claims, name: string, args: Record<string, unknown> = {}) => {
  const r = await callTool(who, name, args);
  return { ok: !r.isError, text: r.content[0].text, data: r.structuredContent! };
};
const form = async (who: Claims, order: Record<string, unknown>) => {
  const form_pass = (await callTool(who, "open_reorder_form"))._meta![FORM_PASS];
  return say(who, "save_reorder_form", { form_pass, ...order });
};
const milk = (quantity: number) => ({ supplier: "Indus Dairy", items: [{ sku: "MILK-1", quantity }] }); // 265 each, the limit is 50 000

describe("the approval limit", () => {
  it("the server decides it from today's costs: at the limit is fine, above it waits", async () => {
    await say(alice, "update_company_settings", { approval_limit: 26_500 });
    expect((await form(bob, milk(100))).data).toMatchObject({ status: "approved", total: 26_500 });
    expect((await form(bob, milk(101))).data).toMatchObject({ status: "waiting_approval", message_for_supplier: null });
    expect((await form(alice, milk(101))).data.status).toBe("waiting_approval"); // a manager's own order waits too
  });

  it("staff cannot approve or cancel, and nobody can approve twice", async () => {
    expect((await say(bob, "approve_purchase_order", { order_no: 7 })).text).toMatch(/^403/);
    expect((await say(bob, "cancel_purchase_order", { order_no: 7, reason: "x" })).text).toMatch(/^403/);
    expect(await statusOf(world, 7)).toBe("waiting_approval");
    const done = await say(alice, "approve_purchase_order", { order_no: 7 });
    expect(done.data.status).toBe("approved");
    expect(done.data.message_for_supplier).toContain("Dear Punjab Mills");
    expect(done.data.history.at(-1)).toMatchObject({ what: "approved", by: "Alice" });
    expect((await say(alice, "approve_purchase_order", { order_no: 7 })).text).toContain("is approved");
  });
});

describe("the order of the steps", () => {
  // Order 5 is sent, 6 approved, 7 waiting, 1 received, 4 cancelled.
  it.each([
    ["approve_purchase_order", { 5: false, 6: false, 1: false, 4: false, 7: true }],
    ["mark_order_sent", { 5: false, 7: false, 1: false, 4: false, 6: true }],
    ["receive_delivery", { 6: false, 7: false, 1: false, 4: false, 5: true }],
    ["cancel_purchase_order", { 1: false, 4: false, 5: true, 6: true, 7: true }],
  ] as [string, Record<number, boolean>][])("%s works only from the right state", async (name, cases) => {
    for (const [order, allowed] of Object.entries(cases)) {
      const before = await statusOf(world, Number(order));
      const r = await say(alice, name, { order_no: Number(order), ...(name === "cancel_purchase_order" ? { reason: "test" } : {}) });
      expect(r.ok, `#${order}: ${r.text}`).toBe(allowed);
      if (!allowed) {
        expect(r.text).toContain("Nothing was changed");
        expect(await statusOf(world, Number(order))).toBe(before);
      }
    }
  });

  // The tools look at the status before they ask for a yes. Between the question and the yes somebody else can be
  // faster, so the change itself has to refuse too.
  it("the change itself refuses a wrong state, without the tool's own check before it", async () => {
    const who = { orgId: A, userId: "u-alice" };
    const wrong = [[approveOrder, [1, 4, 5, 6]], [markSent, [1, 4, 5, 7]], [receiveOrder, [1, 4, 6, 7]], [(q, w, n) => cancelOrder(q, w, n, "test"), [1, 4]]] as [typeof approveOrder, number[]][];
    for (const [change, orders] of wrong) {
      for (const n of orders) {
        const before = await statusOf(world, n);
        await expect(forTenant({ env: env as unknown as DbEnv, orgId: A }, (query) => change(query, who, n)), `#${n}`).rejects.toThrow("so it cannot be");
        expect(await statusOf(world, n)).toBe(before);
      }
    }
  });

  it("the delivery date counts from the day it is sent, and a late order says so", async () => {
    const sent = (await say(bob, "mark_order_sent", { order_no: 6 })).data;
    const days = (Date.parse(sent.expected_date) - Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date()))) / 86_400_000;
    expect(days).toBe(6); // Crescent Packaging
    expect((await say(bob, "show_purchase_order", { order_no: 5 })).data.late).toBe(true);
    expect((await say(bob, "list_purchase_orders", { status: "late" })).data.orders.map((o: { order_no: number }) => o.order_no)).toEqual([5]);
  });
});

describe("a delivery", () => {
  it("adds every line to the stock once, also when five people book it at the same moment", async () => {
    const before = [await stockOf(world, "OIL-5"), await stockOf(world, "TEA-1")];
    const all = await Promise.all(Array.from({ length: 5 }, () => say(bob, "receive_delivery", { order_no: 5 })));
    expect(all.filter((r) => r.ok)).toHaveLength(1);
    expect([await stockOf(world, "OIL-5"), await stockOf(world, "TEA-1")]).toEqual([before[0] + 48, before[1] + 30]);
    expect(await statusOf(world, 5)).toBe("received");
    const [last] = (await say(alice, "list_stock_movements", { product: "OIL-5", limit: 1 })).data.movements;
    expect(last).toMatchObject({ reason: "delivery", order_no: 5, change: 48, by: "Bob" });
  });
});

describe("the draft", () => {
  it("is built bit by bit, warns about the minimum order, and becomes one order", async () => {
    const first = await say(bob, "add_to_draft", { items: [{ product: "milk-1", quantity: 10 }] });
    expect(first.data).toMatchObject({ supplier: "Indus Dairy", total: 2650, needs_approval: false, problems: [] });
    expect(first.data.warnings.join()).toContain("5000");
    await say(bob, "add_to_draft", { items: [{ product: "Butter 200 g [A]", quantity: 20 }], note: "For Monday" });
    expect((await say(bob, "view_draft")).data).toMatchObject({ total: 2650 + 20 * 540, warnings: [], note: "For Monday" });
    const saved = await say(bob, "submit_draft");
    expect(saved.data).toMatchObject({ order_no: 8, status: "approved", total: 13_450 });
    expect((await say(bob, "view_draft")).data.has_draft).toBe(false);
    expect(await countOrders(world)).toBe(8);
  });

  it("refuses a product that this supplier does not sell, and keeps the draft as it was", async () => {
    await say(bob, "add_to_draft", { supplier: "Indus Dairy", items: [{ product: "MILK-1", quantity: 10 }] });
    const wrong = await say(bob, "add_to_draft", { items: [{ product: "RICE-25", quantity: 1 }] });
    if (!wrong.ok) expect(wrong.text).toMatch(/Indus Dairy|does not sell/);
    else expect(wrong.data.problems.join()).toMatch(/Indus Dairy|does not sell/);
    const submit = await say(bob, "submit_draft");
    expect(submit.ok).toBe(wrong.ok ? false : true);
  });

  it("submitting nothing says so", async () => {
    expect((await say(bob, "submit_draft")).text).toMatch(/no draft/i);
  });
});

describe("the reorder form", () => {
  it("suggests what the rules say, and counts what is already on order", async () => {
    const f = (await say(bob, "open_reorder_form")).data;
    const products = f.suppliers.flatMap((s: { products: unknown[] }) => s.products) as { sku: string; in_stock: number; on_order: number; reorder_point: number; suggested: number }[];
    // SUGAR-50 has two suppliers and is suggested at the preferred one only, so look at each product once.
    for (const p of products) expect(products.some((q) => q.sku === p.sku && q.suggested > 0), p.sku).toBe(p.in_stock + p.on_order <= p.reorder_point);
    expect(products.filter((p) => p.suggested > 0).map((p) => p.sku).sort()).toEqual(["FLOUR-20", "MILK-1"]);
    expect(f.prefill.items.length).toBeGreaterThan(0);
  });

  it("fills in what the user said, and names what it did not find", async () => {
    const f = (await say(bob, "open_reorder_form", { supplier: "indus dairy", items: [{ product: "milk-1", quantity: 7 }, { product: "Hover Chair", quantity: 1 }] })).data;
    expect(f.prefill).toEqual({ supplier: "Indus Dairy", items: [{ sku: "MILK-1", quantity: 7 }] });
    expect(f.not_found).toEqual(["Hover Chair"]);
  });

  it("refuses another company's product and supplier, and saves nothing", async () => {
    expect((await form(carol, milk(1))).ok).toBe(false);
    expect((await form(bob, { supplier: "Indus Dairy", items: [{ sku: "RICE-25", quantity: 1 }] })).ok).toBe(false);
    expect([await countOrders(world), await countOrders(world, "test-b")]).toEqual([7, 3]);
  });

  it("20 forms saved at once give 20 orders with 20 different numbers", async () => {
    const passes = await Promise.all(Array.from({ length: 20 }, async () => (await callTool(alice, "open_reorder_form"))._meta![FORM_PASS]));
    const all = await Promise.all(passes.map((form_pass) => say(alice, "save_reorder_form", { form_pass, ...milk(1) })));
    expect(new Set(all.map((r) => r.data?.order_no)).size).toBe(20);
    expect(await countOrders(world, A)).toBe(27);
  });
});

describe("products and suppliers", () => {
  it("a manager adds and changes them, staff cannot", async () => {
    expect((await say(bob, "save_product", { sku: "NEW-1", name: "New" })).text).toMatch(/^403/);
    expect((await say(bob, "save_supplier", { name: "New", delivery_days: 1 })).text).toMatch(/^403/);
    expect((await say(alice, "save_supplier", { name: "Quetta Fruits", delivery_days: 2 })).data).toMatchObject({ result: "added", supplier: { delivery_days: 2 } });
    const added = await say(alice, "save_product", { sku: "apple-1", name: "Apples", unit: "crate", reorder_point: 5, reorder_quantity: 10, supplier: "Quetta Fruits", unit_cost: 900, opening_stock: 4 });
    expect(added.data).toMatchObject({ result: "added", product: { sku: "APPLE-1", in_stock: 4, status: "low", supplier: "Quetta Fruits", unit_cost: 900 } });
    const changed = await say(alice, "save_product", { sku: "APPLE-1", reorder_point: 2 });
    expect(changed.data).toMatchObject({ result: "changed", product: { product: "Apples", reorder_point: 2, unit_cost: 900, status: "ok" } });
    expect((await say(alice, "save_product", { sku: "APPLE-1", opening_stock: 9 })).ok).toBe(false);
  });

  it("a new cost counts for new orders only", async () => {
    await say(alice, "save_product", { sku: "RICE-25", supplier: "Punjab Mills", unit_cost: 1 });
    expect((await say(alice, "show_purchase_order", { order_no: 7 })).data.total).toBe(40 * 7200 + 24 * 3150);
  });
});
