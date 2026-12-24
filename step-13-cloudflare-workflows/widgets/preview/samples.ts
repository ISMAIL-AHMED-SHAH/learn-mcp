// Made-up data for the preview, one entry per state worth looking at.
import type { OrderForm, OrdersPage, SalesSummary, SavedOrder } from "../../src/shapes";

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
type Sample = { page: "orders-table" | "sales-chart" | "order-form"; input: Record<string, unknown>; result: Result };

const ok = (data: OrdersPage | SalesSummary | OrderForm | SavedOrder): Result => ({
  content: [{ type: "text", text: "sample" }],
  structuredContent: { ...data },
});
const failed = (text: string): Result => ({ isError: true, content: [{ type: "text", text }] });

const people = [
  // A customer's name is untrusted text: it must appear as it is, and never run.
  ["<img src=x onerror=alert(1)>", "odd.name@example.com"],
  ["Ayesha Khan", "ayesha.khan@example.com"],
  ["Bilal Ahmed", "bilal.ahmed@example.com"],
] as const;

function ordersPage(first: number, next: string | null): OrdersPage {
  return {
    currency: "USD",
    matching_orders: 12,
    next_cursor: next,
    orders: Array.from({ length: 6 }, (_, i) => {
      const [customer, customer_email] = people[i % people.length];
      return {
        order_id: first - i, order_date: `2026-11-${String(28 - i).padStart(2, "0")}`, customer_id: i, customer, customer_email,
        total: 5220 + i * 137.5,
        items: [
          { product_id: 1, product: "Desk Lamp", quantity: 2, unit_price: 2400 },
          { product_id: 2, product: "Stapler", quantity: 1, unit_price: 420 },
        ],
      };
    }),
  };
}

const totals = { orders: 250, units: 1312, revenue: 1_284_300 };
const months = ["2026-11", "2026-10", "2026-09", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01", "2025-12"];
const row = (label: string, i: number) => ({ label, orders: 12 + ((i * 7) % 11), units: 60 + ((i * 31) % 50), revenue: 61_000 + ((i * 37_123) % 82_000) });

const form: OrderForm = {
  currency: "USD",
  customers: people.map(([name, email]) => ({ name, email })),
  products: [{ name: "Desk Lamp", list_price: 2400 }, { name: "Notebook", list_price: 150 }, { name: "Stapler", list_price: 420 }],
  truncated: false,
  prefill: { customer_email: null, items: [] },
  not_found: [],
};
const filled: OrderForm = {
  ...form,
  prefill: { customer_email: "ayesha.khan@example.com", items: [{ product: "Desk Lamp", quantity: 2 }, { product: "Stapler", quantity: 1 }] },
  not_found: ["Hover Chair"],
};

export const SAMPLES: Record<string, Sample> = {
  "Orders table": { page: "orders-table", input: { limit: 6, customer: "a" }, result: ok(ordersPage(250, "page-2")) },
  "Orders table, none match": { page: "orders-table", input: {}, result: ok({ currency: "USD", matching_orders: 0, orders: [], next_cursor: null }) },
  "Orders table, error": { page: "orders-table", input: {}, result: failed("That cursor is not valid. Call list_orders again without a cursor.") },
  "Sales chart, months": { page: "sales-chart", input: { group_by: "month" }, result: ok({ currency: "USD", group_by: "month", totals, rows: months.map(row), truncated: true }) },
  "Sales chart, products": { page: "sales-chart", input: { group_by: "product" }, result: ok({ currency: "USD", group_by: "product", totals, rows: ["Office Chair", "Standing Desk Mat", "Desk Lamp", "Whiteboard", "Notebook"].map((p, i) => ({ ...row(p, i), revenue: 400_000 / (i + 1) })), truncated: false }) },
  "Order form": { page: "order-form", input: {}, result: ok(form) },
  "Order form, filled in": { page: "order-form", input: {}, result: ok(filled) },
  "Order form, refused": { page: "order-form", input: {}, result: ok(filled) },
};

// What the pretend server says when a widget calls a tool.
export function answer(sample: string, call: { name: string; arguments?: Record<string, unknown> }): Result {
  if (call.name === "list_orders") return ok(ordersPage(244, null));
  if (call.name === "create_order" && sample !== "Order form, refused") return ok({ order: { ...ordersPage(251, null).orders[1], order_id: 251 } });
  return failed('Product not found: "Stapler".');
}
