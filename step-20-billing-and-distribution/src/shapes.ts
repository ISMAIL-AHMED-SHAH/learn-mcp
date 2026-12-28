// The results that both sides read: the server validates against these schemas, and the
// widgets import only the TypeScript types, so the two can never disagree.
import { z } from "zod";
import { PLAN_NAMES } from "./plans";

export const orderShape = z.object({
  order_id: z.number(),
  order_date: z.string(),
  customer_id: z.number(),
  customer: z.string(),
  customer_email: z.string(),
  total: z.number(),
  items: z.array(
    z.object({ product_id: z.number(), product: z.string(), quantity: z.number(), unit_price: z.number() }),
  ),
});

const currency = z.string().describe("The company's 3-letter currency code");

export const ordersPageShape = z.object({
  currency,
  matching_orders: z.number(),
  orders: z.array(orderShape),
  next_cursor: z.string().nullable(),
});

export const salesSummaryShape = z.object({
  currency,
  group_by: z.enum(["month", "product", "customer", "city", "category"]),
  totals: z.object({ orders: z.number(), units: z.number(), revenue: z.number() }),
  rows: z.array(z.object({ label: z.string(), orders: z.number(), units: z.number(), revenue: z.number() })),
  truncated: z.boolean(),
});

export const savedOrderShape = z.object({ order: orderShape });

export const orderFormShape = z.object({
  currency,
  customers: z.array(z.object({ name: z.string(), email: z.string() })),
  products: z.array(z.object({ name: z.string(), list_price: z.number() })),
  // true when the company has more customers or products than the form lists
  truncated: z.boolean(),
  prefill: z.object({
    customer_email: z.string().nullable(),
    items: z.array(z.object({ product: z.string(), quantity: z.number() })),
  }),
  // What the caller asked to fill in, but this company does not have
  not_found: z.array(z.string()),
});

const reportLine = z.object({ label: z.string(), orders: z.number(), units: z.number(), revenue: z.number() });

export const reportStatusShape = z.object({
  report_id: z.string(),
  year: z.number().nullable().describe("The calendar year, or null when the period is not exactly one year"),
  from_date: z.string(),
  to_date: z.string(),
  state: z.enum(["running", "confirming", "waiting", "published", "refused", "expired", "failed", "cancelled"]),
  current_step: z.string().describe("What the run is doing, or was doing when it stopped"),
  orders_read: z.number(),
  orders_total: z.number().nullable().describe("Orders in the period; null until they are counted"),
  finished: z.boolean().describe("true when nothing more will happen"),
  started_at: z.string(),
  published_at: z.string().nullable(),
  stopped_because: z.string().nullable(),
  currency,
  report: z
    .object({
      totals: z.object({ orders: z.number(), units: z.number(), revenue: z.number() }),
      by_month: z.array(reportLine),
      top_products: z.array(reportLine),
      top_customers: z.array(reportLine),
      products_total: z.number(),
      customers_total: z.number(),
    })
    .nullable()
    .describe("null until the numbers are ready"),
});

export const draftShape = z.object({
  has_draft: z.boolean(),
  currency: z.string(),
  customer: z.string().nullable(),
  customer_email: z.string().nullable(),
  order_date: z.string().nullable().describe("null means the day it is submitted"),
  items: z.array(z.object({ product: z.string(), quantity: z.number(), unit_price: z.number().nullable() })),
  total: z.number(),
  problems: z.array(z.string()).describe("What still stops the draft from being submitted; empty when it is ready"),
  expires_at: z.string().nullable(),
});

export const importStatusShape = z.object({
  import_id: z.string(),
  started_at: z.string(),
  state: z.enum(["running", "finished", "refused", "stalled"]),
  finished: z.boolean().describe("true when nothing more will happen, also after a refusal"),
  stopped_because: z.string().nullable(),
  rows_total: z.number(),
  rows_done: z.number(),
  rows_failed: z.number(),
  rows_not_processed: z.number(),
  failure_kinds: z.array(z.object({ problem: z.string(), rows: z.number() })).describe("All failed rows, counted by kind"),
  failures: z.array(z.object({ row: z.number(), reason: z.string() })).describe("The first failed rows; the header is row 1"),
  rows_left: z.array(z.string()).describe("Rows never processed, when the import has stopped"),
});

// ---- The dashboard (src/dashboard.ts) -----------------------------------------------------------------
// The approved blocks. The model picks from this list and from nothing else: a name that is not here is refused.
export const RANKINGS = ["ranking_by_product", "ranking_by_customer", "ranking_by_city", "ranking_by_category"] as const;
export const BLOCKS = ["kpis", "trend", ...RANKINGS, "orders", "draft", "import", "report"] as const;

const days = z.object({ from_date: z.string(), to_date: z.string() });
const line = z.object({ label: z.string(), orders: z.number(), units: z.number(), revenue: z.number() });
const measure = z.object({
  value: z.number().nullable(),
  before: z.number().nullable().describe("The same measure in compared_with"),
  change_percent: z.number().nullable().describe("null when there is nothing to compare with"),
});
const target = z.object({ value: z.number(), reached_percent: z.number() }).nullable();

export const blockShape = z.discriminatedUnion("show", [
  z.object({
    show: z.literal("kpis"),
    revenue: measure, orders: measure, units: measure, average_order: measure,
    revenue_target: target.describe("For the whole period: the monthly target times its months. null: no target, or no whole months"),
    order_target: target,
    month_estimate: z.number().nullable().describe("Only for the running month: revenue so far / days so far x days in the month"),
  }),
  z.object({ show: z.literal("trend"), months: z.array(line.extend({ in_period: z.boolean() })) }),
  z.object({ show: z.enum(RANKINGS), rows: z.array(line), more: z.boolean().describe("true when only the first ones are here") }),
  z.object({
    show: z.literal("orders"), matching_orders: z.number(),
    rows: z.array(z.object({ order_id: z.number(), order_date: z.string(), customer: z.string(), products: z.number(), total: z.number() })),
  }),
  z.object({ show: z.literal("draft"), draft: draftShape }),
  z.object({ show: z.literal("import"), import: importStatusShape.nullable() }),
  z.object({
    show: z.literal("report"),
    report: reportStatusShape.omit({ report: true, currency: true }).extend({ totals: z.object({ orders: z.number(), units: z.number(), revenue: z.number() }).nullable() }).nullable(),
  }),
]);

export const dashboardShape = z.object({
  currency,
  period: days
    .extend({ name: z.string(), in_progress: z.boolean(), compared_with: days, earlier: days, later: days.nullable() })
    .nullable()
    .describe("null when no block needs a period"),
  blocks: z.array(blockShape),
});

export const myPlanShape = z.object({
  plan: z.enum(PLAN_NAMES),
  plan_title: z.string(),
  units_used: z.number(),
  units_limit: z.number(),
  units_left: z.number(),
  resets_on: z.string().describe("The day counting starts again, UTC"),
  ends_on: z.string().nullable().describe("Set when the plan was cancelled: its last day"),
  payment_problem: z.boolean().describe("true when the last payment failed and Stripe is trying again"),
  costs: z.object({ tool_call: z.number(), import_rows_per_unit: z.number(), report_per_year: z.number() }),
  plans: z.array(z.object({ title: z.string(), usd_per_month: z.number(), units: z.number() })).describe("The plans that can be bought"),
  manage_url: z.string().nullable().describe("Where an owner or admin can change the plan. null for everyone else"),
});

export type MyPlan = z.infer<typeof myPlanShape>;
export type OrderRow = z.infer<typeof orderShape>;
export type OrdersPage = z.infer<typeof ordersPageShape>;
export type SalesSummary = z.infer<typeof salesSummaryShape>;
export type SavedOrder = z.infer<typeof savedOrderShape>;
export type OrderForm = z.infer<typeof orderFormShape>;
export type ReportStatus = z.infer<typeof reportStatusShape>;
export type DraftView = z.infer<typeof draftShape>;
export type ImportView = z.infer<typeof importStatusShape>;
export type BlockName = (typeof BLOCKS)[number];
export type RankingName = (typeof RANKINGS)[number];
export type Block = z.infer<typeof blockShape>;
export type Dashboard = z.infer<typeof dashboardShape>;
