// Made-up data for the preview, one entry per state worth looking at.
import type { Dashboard, PurchaseOrder, ReorderForm, StockPage, StockRow } from "../../src/shapes";

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
type Sample = { page: "dashboard" | "stock-table" | "reorder-form" | "purchase-order"; input: Record<string, unknown>; result: Result };
const ok = (data: Dashboard | StockPage | ReorderForm | PurchaseOrder): Result => ({ content: [{ type: "text", text: "The same in words" }], structuredContent: data });

const row = (sku: string, product: string, unit: string, in_stock: number, reorder_point: number, on_order: number, supplier: string, unit_cost: number): StockRow => ({
  sku, product, unit, in_stock, on_order, reorder_point, reorder_quantity: reorder_point * 2, supplier, unit_cost, value: in_stock * unit_cost,
  status: in_stock === 0 ? "out" : in_stock <= reorder_point ? "low" : "ok",
});
const products = [
  row("BAG-L", "Paper Bag Large", "bundle", 40, 20, 0, "Crescent Packaging", 450), row("MILK-1", "UHT Milk 1 L", "carton", 0, 60, 0, "Indus Dairy", 265),
  row("OIL-5", "Cooking Oil 5 L", "can", 11, 24, 48, "Lucky Traders", 2650), row("RICE-25", "Basmati Rice 25 kg", "bag", 19, 20, 40, "Punjab Mills", 7200),
  row("TAPE-48", "Packing Tape 48 mm <img src=x onerror=alert(1)>", "roll", 20, 36, 72, "Crescent Packaging", 145),
];
const stock: StockPage = { currency: "PKR", show: "all", matching_products: 12, running_low: 4, products, next_cursor: "TAPE-48" };
const order: PurchaseOrder = {
  currency: "PKR", order_no: 7, supplier: "Punjab Mills", supplier_contact: "Ayesha, 0300-0000002", status: "waiting_approval", late: false,
  lines: [
    { sku: "LENTIL-10", product: "Red Lentils 10 kg", unit: "bag", quantity: 24, unit_cost: 3150, line_total: 75600 },
    { sku: "RICE-25", product: "Basmati Rice 25 kg", unit: "bag", quantity: 40, unit_cost: 7200, line_total: 288000 },
  ],
  total: 363600, approval_limit: 50000, expected_date: null, note: "Before the weekend, please", history: [{ what: "created", at: "2026-12-26 10:00", by: "Bilal" }], cancel_reason: "",
  next_step: "It is above the company's approval limit: a manager must approve it.", message_for_supplier: null,
};
const approved: PurchaseOrder = {
  ...order, status: "approved", history: [...order.history, { what: "approved", at: "2026-12-27 09:12", by: "Sana" }], next_step: "A person must send the text to the supplier.",
  message_for_supplier: "Purchase order #7 from Karachi Grocers\n\nDear Punjab Mills,\n\nplease deliver:\n- 24 bag Red Lentils 10 kg (LENTIL-10) at 3150 PKR\n- 40 bag Basmati Rice 25 kg (RICE-25) at 7200 PKR\nTotal: 363600 PKR\n\nThank you.",
};
const sent: PurchaseOrder = { ...approved, status: "sent", late: true, expected_date: "2026-12-14", history: [...approved.history, { what: "sent", at: "2026-12-11 10:00", by: "Bilal" }] };
const form: ReorderForm = {
  currency: "PKR", approval_limit: 50000, truncated: false, not_found: ["Hover Chair"],
  suppliers: [
    { name: "Indus Dairy", delivery_days: 1, minimum_order: 5000, products: [
      { sku: "BUTTER-200", product: "Butter 200 g", unit: "pack", unit_cost: 540, in_stock: 45, on_order: 0, reorder_point: 30, suggested: 0 },
      { sku: "MILK-1", product: "UHT Milk 1 L", unit: "carton", unit_cost: 265, in_stock: 0, on_order: 0, reorder_point: 60, suggested: 120 },
    ] },
    { name: "Punjab Mills", delivery_days: 5, minimum_order: 30000, products: products.filter((p) => p.supplier === "Punjab Mills").map((p) => ({ ...p, unit_cost: 7200, suggested: 0 })) },
  ],
  prefill: { supplier: "Indus Dairy", items: [{ sku: "MILK-1", quantity: 120 }] },
};
const period = { name: "Last 30 days", from_date: "2026-11-30", to_date: "2026-12-29", compared_with: { from_date: "2026-10-31", to_date: "2026-11-29" } };
const dashboard: Dashboard = {
  currency: "PKR", today: "2026-12-29", period,
  blocks: [
    { show: "kpis", stock_value: 1_204_350, products: 12, running_low: 4, out_of_stock: 1, waiting_approval: 1, late_deliveries: 1, open_orders_value: 561_140, units_sold: 742, units_sold_before: 690, change_percent: 7.5 },
    { show: "running_low", matching_products: 4, rows: products.slice(1) },
    { show: "sold_by_month", rows: [["2026-07", 0], ["2026-08", 0], ["2026-09", 0], ["2026-10", 560], ["2026-11", 701], ["2026-12", 598]].map(([label, value]) => ({ label: String(label), value: Number(value) })) },
  ],
};
const money: Dashboard = {
  currency: "PKR", today: "2026-12-29", period,
  blocks: [
    { show: "value_by_supplier", rows: [{ label: "Punjab Mills", value: 640_000 }, { label: "Lucky Traders", value: 402_350 }, { label: "Crescent Packaging", value: 162_000 }] },
    { show: "open_orders", matching_orders: 3, rows: [
      { order_no: 7, supplier: "Punjab Mills", status: "waiting_approval", total: 363_600, products: 2, created_on: "2026-12-26", expected_date: null, late: false },
      { order_no: 5, supplier: "Lucky Traders", status: "sent", total: 171_600, products: 2, created_on: "2026-12-10", expected_date: "2026-12-14", late: true },
    ] },
    { show: "urgent_buying", purchases: 2, paid: 49_900, paid_more: 5_640, paid_more_before: 0, not_compared: 0, rows: [{ label: "Cooking Oil 5 L", value: 29_500 }, { label: "Black Tea 1 kg", value: 20_400 }] },
    { show: "draft", draft: { has_draft: true, currency: "PKR", supplier: "Indus Dairy", expected_date: null, note: "", items: [{ sku: "MILK-1", product: "UHT Milk 1 L", quantity: 10, unit_cost: 265 }], total: 2650, needs_approval: false, problems: [], warnings: ["Indus Dairy asks for at least 5000 PKR per order, and this is 2650."], expires_at: "2026-12-30T10:00:00Z" } },
  ],
};

export const SAMPLES: Record<string, Sample> = {
  "Stock table": { page: "stock-table", input: { limit: 5 }, result: ok(stock) },
  "Stock table, empty": { page: "stock-table", input: {}, result: ok({ ...stock, show: "running_low", matching_products: 0, running_low: 0, products: [], next_cursor: null }) },
  "Reorder form": { page: "reorder-form", input: {}, result: { ...ok(form) } },
  "Purchase order, waiting": { page: "purchase-order", input: { order_no: 7 }, result: ok(order) },
  "Purchase order, approved": { page: "purchase-order", input: { order_no: 7 }, result: ok(approved) },
  "Purchase order, late": { page: "purchase-order", input: { order_no: 7 }, result: ok(sent) },
  "Dashboard, overview": { page: "dashboard", input: {}, result: ok(dashboard) },
  "Dashboard, money and orders": { page: "dashboard", input: {}, result: ok(money) },
  "An error": { page: "purchase-order", input: {}, result: { isError: true, content: [{ type: "text", text: "There is no purchase order #99." }] } },
};

// What the pretend server says when a screen calls a tool.
export function answer(_sample: string, call: { name: string; arguments?: Record<string, unknown> }): Result {
  if (call.name === "show_stock") {
    const low = call.arguments?.show === "running_low";
    return ok({ ...stock, show: low ? "running_low" : "all", matching_products: low ? 4 : 12, products: low ? products.slice(1) : products, next_cursor: null });
  }
  if (call.name === "save_reorder_form") return ok({ ...order, status: "approved", supplier: "Indus Dairy", total: 31_800, lines: [{ sku: "MILK-1", product: "UHT Milk 1 L", unit: "carton", quantity: 120, unit_cost: 265, line_total: 31_800 }], message_for_supplier: approved.message_for_supplier });
  if (call.name === "mark_order_sent") return ok({ ...sent, late: false });
  return { isError: true, content: [{ type: "text", text: "Not in this preview." }] };
}
