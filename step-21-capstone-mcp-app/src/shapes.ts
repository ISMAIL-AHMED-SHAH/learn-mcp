// The results that both sides read: the server validates against these schemas, and the
// widgets import only the TypeScript types, so the two can never disagree.
import { z } from "zod";

const currency = z.string().describe("The company's 3-letter currency code");

export const STOCK_STATUS = ["ok", "low", "out"] as const;
export const stockRowShape = z.object({
  sku: z.string(),
  product: z.string(),
  unit: z.string(),
  in_stock: z.number().describe("The sum of all movements"),
  on_order: z.number().describe("Ordered and not yet received"),
  reorder_point: z.number(),
  reorder_quantity: z.number(),
  status: z.enum(STOCK_STATUS).describe("out: nothing left; low: at or below the reorder point"),
  supplier: z.string().nullable().describe("The preferred supplier"),
  unit_cost: z.number().nullable().describe("The preferred supplier's cost today"),
  value: z.number().describe("in_stock x unit_cost"),
});
export const stockPageShape = z.object({
  currency,
  show: z.enum(["all", "running_low"]),
  matching_products: z.number(),
  running_low: z.number().describe("How many of the matching products are low or out"),
  products: z.array(stockRowShape),
  next_cursor: z.string().nullable(),
});

export const MOVEMENT_REASONS = ["opening", "sold", "damaged", "returned_by_customer", "returned_to_supplier", "count_correction", "delivery", "urgent_purchase"] as const;
export const movementShape = z.object({
  at: z.string().describe("In the company's time zone"),
  sku: z.string(),
  product: z.string(),
  change: z.number(),
  reason: z.enum(MOVEMENT_REASONS),
  order_no: z.number().nullable(),
  paid_total: z.number().nullable().describe("Only for urgent_purchase"),
  note: z.string(),
  by: z.string().nullable(),
});
export const movementsShape = z.object({
  matching_movements: z.number(),
  net_change: z.number().describe("The sum over all matching movements, not only this page"),
  movements: z.array(movementShape),
  next_cursor: z.string().nullable(),
});
export const savedMovementShape = z.object({
  sku: z.string(), product: z.string(), unit: z.string(), change: z.number(), in_stock: z.number(), reorder_point: z.number(), status: z.enum(STOCK_STATUS),
  paid_more: z.number().nullable().describe("Only for urgent_purchase: how much more than from the usual supplier. A minus number: it was cheaper"),
});

export const supplierShape = z.object({
  name: z.string(),
  contact: z.string(),
  delivery_days: z.number(),
  minimum_order: z.number(),
  return_days: z.number(),
  payment_days: z.number(),
  note: z.string(),
  products: z.array(z.object({ sku: z.string(), product: z.string(), unit_cost: z.number(), preferred: z.boolean() })),
  more_products: z.number().describe("How many products are not in the list"),
});
export const suppliersShape = z.object({ currency, matching_suppliers: z.number(), suppliers: z.array(supplierShape) });

export const ORDER_STATUS = ["waiting_approval", "approved", "sent", "received", "cancelled"] as const;
export const orderRowShape = z.object({
  order_no: z.number(),
  supplier: z.string(),
  status: z.enum(ORDER_STATUS),
  total: z.number(),
  products: z.number(),
  created_on: z.string(),
  expected_date: z.string().nullable(),
  late: z.boolean().describe("Sent, and the expected date has passed"),
});
export const ordersPageShape = z.object({
  currency,
  matching_orders: z.number(),
  orders: z.array(orderRowShape),
  next_cursor: z.string().nullable(),
});

export const purchaseOrderShape = z.object({
  currency,
  order_no: z.number(),
  supplier: z.string(),
  supplier_contact: z.string(),
  status: z.enum(ORDER_STATUS),
  late: z.boolean(),
  lines: z.array(z.object({ sku: z.string(), product: z.string(), unit: z.string(), quantity: z.number(), unit_cost: z.number(), line_total: z.number() })),
  total: z.number(),
  approval_limit: z.number().describe("The company's limit today"),
  expected_date: z.string().nullable(),
  note: z.string(),
  history: z.array(z.object({ what: z.enum(["created", "approved", "sent", "received", "cancelled"]), at: z.string(), by: z.string().nullable().describe("null: approved by the rule, at or below the limit") })),
  cancel_reason: z.string(),
  next_step: z.string(),
  message_for_supplier: z.string().nullable().describe("Ready to copy. This server never sends it"),
});

const formProduct = z.object({
  sku: z.string(), product: z.string(), unit: z.string(), unit_cost: z.number(), in_stock: z.number(), on_order: z.number(), reorder_point: z.number(),
  suggested: z.number().describe("The reorder quantity when stock plus orders on the way are at or below the reorder point, else 0"),
});
export const reorderFormShape = z.object({
  currency,
  approval_limit: z.number(),
  suppliers: z.array(z.object({ name: z.string(), delivery_days: z.number(), minimum_order: z.number(), products: z.array(formProduct) })),
  truncated: z.boolean().describe("true when the company has more suppliers or products than the form lists"),
  prefill: z.object({ supplier: z.string().nullable(), items: z.array(z.object({ sku: z.string(), quantity: z.number() })) }),
  not_found: z.array(z.string()).describe("What was asked for, but this supplier or company does not have"),
});

export const draftShape = z.object({
  has_draft: z.boolean(),
  currency,
  supplier: z.string().nullable(),
  expected_date: z.string().nullable().describe("null: counted from the day it is sent"),
  note: z.string(),
  items: z.array(z.object({ sku: z.string(), product: z.string(), quantity: z.number(), unit_cost: z.number().nullable() })),
  total: z.number(),
  needs_approval: z.boolean().describe("true when the total is above the company's limit"),
  problems: z.array(z.string()).describe("What still stops the draft from being submitted; empty when it is ready"),
  warnings: z.array(z.string()).describe("Worth telling the user, but it does not stop the order"),
  expires_at: z.string().nullable(),
});

// ---- The dashboard (src/dashboard.ts) ------------------------------------------------------------------
// The approved blocks. The model picks from this list and from nothing else: a name that is not here is refused.
export const BLOCKS = ["kpis", "running_low", "sold_by_month", "top_products", "value_by_supplier", "open_orders", "urgent_buying", "draft"] as const;
const days = z.object({ from_date: z.string(), to_date: z.string() });
const bar = z.object({ label: z.string(), value: z.number() });

export const blockShape = z.discriminatedUnion("show", [
  z.object({
    show: z.literal("kpis"),
    stock_value: z.number(), products: z.number(), running_low: z.number(), out_of_stock: z.number(),
    waiting_approval: z.number(), late_deliveries: z.number(), open_orders_value: z.number(),
    units_sold: z.number(), units_sold_before: z.number(), change_percent: z.number().nullable().describe("null when there is nothing to compare with"),
  }),
  z.object({ show: z.literal("running_low"), matching_products: z.number(), rows: z.array(stockRowShape) }),
  z.object({ show: z.literal("sold_by_month"), rows: z.array(bar) }),
  z.object({ show: z.literal("top_products"), rows: z.array(bar), more: z.boolean() }),
  z.object({ show: z.literal("value_by_supplier"), rows: z.array(bar) }),
  z.object({ show: z.literal("open_orders"), matching_orders: z.number(), rows: z.array(orderRowShape) }),
  z.object({
    show: z.literal("urgent_buying"),
    purchases: z.number(), paid: z.number(),
    paid_more: z.number().describe("Paid above the usual supplier's cost of that day. A minus number: cheaper"),
    paid_more_before: z.number().describe("The same for the days before"),
    not_compared: z.number().describe("Purchases of products without a usual supplier. They are not in paid_more"),
    rows: z.array(bar).describe("What was paid, by product, the 8 biggest"),
  }),
  z.object({ show: z.literal("draft"), draft: draftShape }),
]);
export const dashboardShape = z.object({
  currency,
  today: z.string(),
  period: days.extend({ name: z.string(), compared_with: days }).describe("Only units sold, sold_by_month, top_products and urgent_buying use it. Everything else is the state now"),
  blocks: z.array(blockShape),
});

export type StockRow = z.infer<typeof stockRowShape>;
export type StockPage = z.infer<typeof stockPageShape>;
export type Movement = z.infer<typeof movementShape>;
export type OrderStatus = (typeof ORDER_STATUS)[number];
export type OrderRow = z.infer<typeof orderRowShape>;
export type PurchaseOrder = z.infer<typeof purchaseOrderShape>;
export type ReorderForm = z.infer<typeof reorderFormShape>;
export type DraftView = z.infer<typeof draftShape>;
export type BlockName = (typeof BLOCKS)[number];
export type Block = z.infer<typeof blockShape>;
export type Dashboard = z.infer<typeof dashboardShape>;
