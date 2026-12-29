// Made-up data for the preview, one entry per state worth looking at.
import type { Block, Dashboard, MyPlan, OrderForm, OrdersPage, ReportStatus, SalesSummary, SavedOrder } from "../../src/shapes";

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
type Sample = { page: "dashboard" | "orders-table" | "sales-chart" | "order-form" | "task-status" | "my-plan"; input: Record<string, unknown>; result: Result };

const ok = (data: Dashboard | OrdersPage | SalesSummary | OrderForm | SavedOrder | ReportStatus | MyPlan): Result => ({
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

const quarter = {
  name: "July to September 2026", from_date: "2026-07-01", to_date: "2026-09-30", in_progress: false,
  compared_with: { from_date: "2026-04-01", to_date: "2026-06-30" }, earlier: { from_date: "2026-04-01", to_date: "2026-06-30" }, later: { from_date: "2026-10-01", to_date: "2026-12-31" },
};
const month = {
  name: "December 2026, so far", from_date: "2026-12-01", to_date: "2026-12-28", in_progress: true,
  compared_with: { from_date: "2026-11-01", to_date: "2026-11-28" }, earlier: { from_date: "2026-11-01", to_date: "2026-11-30" }, later: null,
};
const measure = (value: number, before: number | null, change_percent: number | null) => ({ value, before, change_percent });
const kpis: Block = {
  show: "kpis", revenue: measure(1_514_210.5, 1_402_880, 7.9), orders: measure(63, 66, -4.5), units: measure(318, 318, 0), average_order: measure(24_035.09, 21_255.76, 13.1),
  revenue_target: { value: 1_500_000, reached_percent: 100.9 }, order_target: { value: 75, reached_percent: 84 }, month_estimate: null,
};
const trend: Block = {
  show: "trend",
  months: ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"].map((label, i) => ({ ...row(label, i), in_period: i > 2 })),
};
const ranking = (show: "ranking_by_product" | "ranking_by_customer" | "ranking_by_city" | "ranking_by_category", labels: readonly string[], more: boolean): Block => ({ show, rows: lines(labels), more });
const byProduct = ranking("ranking_by_product", ["Office Chair", "Standing Desk Mat", "Desk Lamp", "Whiteboard 90x60", "<img src=x onerror=alert(1)>"], true);
const byCity = ranking("ranking_by_city", ["Karachi", "Lahore", "Islamabad", "Multan"], false);
const dashboard = (period: Dashboard["period"], ...blocks: Block[]): Dashboard => ({ currency: "USD", period, blocks });
const draftOrder = {
  has_draft: true, currency: "USD", customer: "Ayesha Khan", customer_email: "ayesha.khan@example.com", order_date: null, total: 5220,
  items: [{ product: "Desk Lamp", quantity: 2, unit_price: 2400 }, { product: "Stapler", quantity: 1, unit_price: 420 }], problems: [], expires_at: "2026-12-30T09:00:00.000Z",
};
const importing = {
  import_id: "22222222-2222-4222-8222-222222222222", started_at: "2026-12-28T09:00:00.000Z", state: "running" as const, finished: false, stopped_because: null,
  rows_total: 200, rows_done: 145, rows_failed: 3, rows_not_processed: 52, failure_kinds: [], failures: [], rows_left: [],
};

const myPlan: MyPlan = {
  plan: "pro", plan_title: "Pro", units_used: 1240, units_limit: 3000, units_left: 1760, resets_on: "2027-01-01", ends_on: null, payment_problem: false,
  costs: { tool_call: 1, import_rows_per_unit: 10, report_per_year: 25 },
  plans: [{ title: "Pro", usd_per_month: 29, units: 3000 }, { title: "Team", usd_per_month: 99, units: 15000 }],
  manage_url: "https://example.com/billing",
};

export const SAMPLES: Record<string, Sample> = {
  "Dashboard, a quarter": { page: "dashboard", input: { blocks: ["kpis", "trend", "ranking_by_product"], period: "last_quarter" }, result: ok(dashboard(quarter, kpis, trend, byProduct)) },
  "Dashboard, this month": { page: "dashboard", input: { blocks: ["kpis"], period: "this_month" }, result: ok(dashboard(month, {
    ...kpis, revenue: measure(301_200, 0, null), orders: measure(12, 0, null), units: measure(60, 0, null), average_order: { value: 25_100, before: null, change_percent: null },
    revenue_target: { value: 500_000, reached_percent: 60.2 }, order_target: null, month_estimate: 333_471.43,
  })) },
  "Dashboard, pending work": { page: "dashboard", input: { blocks: ["import", "draft"] }, result: ok(dashboard(null, { show: "import", import: importing }, { show: "draft", draft: draftOrder })) },
  "Dashboard, orders and report": { page: "dashboard", input: { blocks: ["orders", "ranking_by_city", "report"], period: "last_quarter" }, result: ok(dashboard(quarter,
    { show: "orders", matching_orders: 63, rows: ordersPage(250, null).orders.map((o) => ({ order_id: o.order_id, order_date: o.order_date, customer: o.customer, products: 2, total: o.total })) },
    byCity, { show: "report", report: { ...running, totals } })) },
  "Dashboard, nothing there": { page: "dashboard", input: { blocks: ["trend", "orders", "draft", "import"], period: "last_month" }, result: ok(dashboard({ ...month, name: "March 2011", later: month.earlier },
    { show: "trend", months: [{ label: "2011-03", orders: 0, units: 0, revenue: 0, in_period: true }] }, { show: "orders", matching_orders: 0, rows: [] },
    { show: "draft", draft: { ...draftOrder, has_draft: false } }, { show: "import", import: null })) },
  "Orders table": { page: "orders-table", input: { limit: 6, customer: "a" }, result: ok(ordersPage(250, "page-2")) },
  "Orders table, none match": { page: "orders-table", input: {}, result: ok({ currency: "USD", matching_orders: 0, orders: [], next_cursor: null }) },
  "Orders table, error": { page: "orders-table", input: {}, result: failed("That cursor is not valid. Call list_orders again without a cursor.") },
  "Sales chart, months": { page: "sales-chart", input: { group_by: "month" }, result: ok({ currency: "USD", group_by: "month", totals, rows: months.map(row), truncated: true }) },
  "Sales chart, products": { page: "sales-chart", input: { group_by: "product" }, result: ok({ currency: "USD", group_by: "product", totals, rows: ["Office Chair", "Standing Desk Mat", "Desk Lamp", "Whiteboard", "Notebook"].map((p, i) => ({ ...row(p, i), revenue: 400_000 / (i + 1) })), truncated: false }) },
  "Order form": { page: "order-form", input: {}, result: ok(form) },
  "Order form, filled in": { page: "order-form", input: {}, result: ok(filled) },
  "Order form, refused": { page: "order-form", input: {}, result: ok(filled) },
  "Plan, admin": { page: "my-plan", input: {}, result: ok(myPlan) },
  "Plan, limit reached": { page: "my-plan", input: {}, result: ok({ ...myPlan, plan: "free", plan_title: "Free", units_used: 100, units_limit: 100, units_left: 0 }) },
  "Plan, member, cancelled": { page: "my-plan", input: {}, result: ok({ ...myPlan, manage_url: null, ends_on: "2027-01-14", payment_problem: true }) },
  "Report, running": { page: "task-status", input: {}, result: ok(running) },
  "Report, asking": { page: "task-status", input: {}, result: ok({ ...running, ...long, state: "confirming", current_step: "waiting for the answer about its size", orders_read: 0 }) },
  "Report, ready": { page: "task-status", input: {}, result: ok(ready) },
  "Report, cancelled": { page: "task-status", input: {}, result: ok({ ...running, ...long, state: "cancelled", finished: true, stopped_because: "Its owner cancelled it." }) },
};

// What the pretend server says when a widget calls a tool.
export function answer(sample: string, call: { name: string; arguments?: Record<string, unknown> }): Result {
  if (call.name === "show_dashboard") return ok(dashboard({ ...quarter, name: "April to June 2026", ...quarter.earlier, compared_with: { from_date: "2026-01-01", to_date: "2026-03-31" } }, kpis, byProduct));
  if (call.name === "list_orders") return ok(ordersPage(244, null));
  // The first check of a running report finds it finished.
  if (call.name === "get_report_status") return ok(sample === "Report, running" ? ready : { ...running, ...long, state: "confirming", orders_read: 0 });
  if (call.name === "save_order_form" && sample !== "Order form, refused") return ok({ order: { ...ordersPage(251, null).orders[1], order_id: 251 } });
  return failed('Product not found: "Stapler".');
}
