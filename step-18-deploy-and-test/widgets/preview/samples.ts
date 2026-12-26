// Made-up data for the preview, one entry per state worth looking at.
import type { OrderForm, OrdersPage, ReportStatus, SalesSummary, SavedOrder } from "../../src/shapes";

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
type Sample = { page: "orders-table" | "sales-chart" | "order-form" | "task-status"; input: Record<string, unknown>; result: Result };

const ok = (data: OrdersPage | SalesSummary | OrderForm | SavedOrder | ReportStatus): Result => ({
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

const running: ReportStatus = {
  report_id: "11111111-1111-4111-8111-111111111111", year: 2026, from_date: "2026-01-01", to_date: "2026-12-31",
  state: "running", current_step: "reading orders", orders_read: 1500, orders_total: 4210, finished: false,
  started_at: "2026-12-24T09:00:00.000Z", published_at: null, stopped_because: null, currency: "USD", report: null,
};
const lines = (labels: readonly string[]) => labels.map((label, i) => ({ ...row(label, i), revenue: 400_000 / (i + 1) }));
const ready: ReportStatus = {
  ...running, state: "waiting", current_step: "waiting for approval", orders_read: 4210,
  report: {
    totals, by_month: [...months].reverse().map(row), top_products: lines(["Office Chair", "Desk Lamp", "Notebook"]), products_total: 14,
    top_customers: lines(people.map(([name]) => name)), customers_total: 3,
  },
};
const long = { year: null, from_date: "2025-07-01" };

export const SAMPLES: Record<string, Sample> = {
  "Orders table": { page: "orders-table", input: { limit: 6, customer: "a" }, result: ok(ordersPage(250, "page-2")) },
  "Orders table, none match": { page: "orders-table", input: {}, result: ok({ currency: "USD", matching_orders: 0, orders: [], next_cursor: null }) },
  "Orders table, error": { page: "orders-table", input: {}, result: failed("That cursor is not valid. Call list_orders again without a cursor.") },
  "Sales chart, months": { page: "sales-chart", input: { group_by: "month" }, result: ok({ currency: "USD", group_by: "month", totals, rows: months.map(row), truncated: true }) },
  "Sales chart, products": { page: "sales-chart", input: { group_by: "product" }, result: ok({ currency: "USD", group_by: "product", totals, rows: ["Office Chair", "Standing Desk Mat", "Desk Lamp", "Whiteboard", "Notebook"].map((p, i) => ({ ...row(p, i), revenue: 400_000 / (i + 1) })), truncated: false }) },
  "Order form": { page: "order-form", input: {}, result: ok(form) },
  "Order form, filled in": { page: "order-form", input: {}, result: ok(filled) },
  "Order form, refused": { page: "order-form", input: {}, result: ok(filled) },
  "Report, running": { page: "task-status", input: {}, result: ok(running) },
  "Report, asking": { page: "task-status", input: {}, result: ok({ ...running, ...long, state: "confirming", current_step: "waiting for the answer about its size", orders_read: 0 }) },
  "Report, ready": { page: "task-status", input: {}, result: ok(ready) },
  "Report, cancelled": { page: "task-status", input: {}, result: ok({ ...running, ...long, state: "cancelled", finished: true, stopped_because: "Its owner cancelled it." }) },
};

// What the pretend server says when a widget calls a tool.
export function answer(sample: string, call: { name: string; arguments?: Record<string, unknown> }): Result {
  if (call.name === "list_orders") return ok(ordersPage(244, null));
  // The first check of a running report finds it finished.
  if (call.name === "get_report_status") return ok(sample === "Report, running" ? ready : { ...running, ...long, state: "confirming", orders_read: 0 });
  if (call.name === "save_order_form" && sample !== "Order form, refused") return ok({ order: { ...ordersPage(251, null).orders[1], order_id: 251 } });
  return failed('Product not found: "Stapler".');
}
