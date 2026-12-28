// The results that both sides read: the server validates against these schemas, and the
// widgets import only the TypeScript types, so the two can never disagree.
import { z } from "zod";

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
  group_by: z.enum(["month", "product", "customer"]),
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

export type OrderRow = z.infer<typeof orderShape>;
export type OrdersPage = z.infer<typeof ordersPageShape>;
export type SalesSummary = z.infer<typeof salesSummaryShape>;
export type SavedOrder = z.infer<typeof savedOrderShape>;
export type OrderForm = z.infer<typeof orderFormShape>;
export type ReportStatus = z.infer<typeof reportStatusShape>;
