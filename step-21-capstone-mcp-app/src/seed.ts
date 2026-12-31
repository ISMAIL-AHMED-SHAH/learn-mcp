// Sample data for a company, so that a new account has something to look at. Run by the owner's scripts and by tests.
// Call these on ONE connection: they use a transaction. Row-level security applies to the owner too (FORCE), so this
// sets the company the same way forTenant does.
//
// The dates are fixed (October to December 2026) and nothing is random, so an answer worked out by hand in
// verification/oracle.md stays right however often the data is loaded.
import type { Query } from "./db";

const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAMPLE_USER = "sample-data"; // the same as in src/identity.ts
// Children first. The audit log is not here: nobody deletes it.
const TABLES = ["stock_movements", "purchase_order_lines", "purchase_orders", "supplier_products", "products", "suppliers", "company_settings", "company_playbooks"] as const;

type Supplier = [name: string, contact: string, delivery: number, minimum: number, returns: number, payment: number, note: string];
// sold: units per week. Each week is a little different, but always in the same way (soldIn).
type Product = [sku: string, name: string, unit: string, point: number, quantity: number, supplier: number, cost: number, opening: number, sold: number, second?: [supplier: number, cost: number]];
type Order = {
  supplier: number; made: string; status: "waiting_approval" | "approved" | "sent" | "received" | "cancelled"; sent?: string; expected?: string; received?: string;
  note?: string; lines: [sku: string, quantity: number][];
};
type Sample = {
  settings: [currency: string, limit: number, zone: string];
  playbook: [target: number, cover: number, rules: string[], steps: string[]] | null;
  suppliers: Supplier[]; products: Product[]; orders: Order[]; other: [day: string, sku: string, change: number, reason: string, note: string, paid?: number][];
};

export const SAMPLES: Record<"grocery" | "hardware", Sample> = {
  grocery: {
    settings: ["PKR", 50_000, "Asia/Karachi"],
    playbook: [600_000, 14, ["Order dairy on Monday only, because the cold van comes on Wednesday", "Never hold more than 6 weeks of any food"], ["The storekeeper prepares the order", "The manager approves it above the limit"]],
    suppliers: [
      ["Lucky Traders", "Imran, 0300-0000001", 3, 20_000, 7, 15, "Call before 11 in the morning"],
      ["Indus Dairy", "orders@indus-dairy.example", 1, 5_000, 0, 7, "No returns on dairy"],
      ["Crescent Packaging", "sales@crescent.example", 6, 10_000, 14, 30, ""],
      ["Punjab Mills", "Ayesha, 0300-0000002", 5, 30_000, 7, 30, "Closed on Friday"],
    ],
    products: [
      ["RICE-25", "Basmati Rice 25 kg", "bag", 20, 40, 3, 7_200, 90, 8],
      ["FLOUR-20", "Wheat Flour 20 kg", "bag", 30, 60, 3, 2_450, 120, 12],
      ["SUGAR-50", "Sugar 50 kg", "bag", 10, 20, 0, 6_900, 75, 4, [3, 7_050]],
      ["OIL-5", "Cooking Oil 5 L", "can", 24, 48, 0, 2_650, 175, 13],
      ["TEA-1", "Black Tea 1 kg", "pack", 15, 30, 0, 1_480, 65, 5],
      ["LENTIL-10", "Red Lentils 10 kg", "bag", 12, 24, 3, 3_150, 55, 4],
      ["SALT-1", "Iodised Salt 1 kg", "pack", 50, 100, 0, 62, 420, 24],
      ["MILK-1", "UHT Milk 1 L", "carton", 60, 120, 1, 265, 110, 40],
      ["BUTTER-200", "Butter 200 g", "pack", 30, 60, 1, 540, 90, 12],
      ["BAG-S", "Paper Bag Small", "bundle", 20, 50, 2, 310, 115, 7],
      ["BAG-L", "Paper Bag Large", "bundle", 20, 50, 2, 450, 140, 8],
      ["TAPE-48", "Packing Tape 48 mm", "roll", 36, 72, 2, 145, 160, 11, [0, 160]],
    ],
    orders: [
      { supplier: 1, made: "2026-10-12", status: "received", sent: "2026-10-12", received: "2026-10-13", lines: [["MILK-1", 240], ["BUTTER-200", 60]] },
      { supplier: 3, made: "2026-10-30", status: "received", sent: "2026-10-31", received: "2026-11-05", lines: [["RICE-25", 40], ["FLOUR-20", 60]] },
      { supplier: 1, made: "2026-11-23", status: "received", sent: "2026-11-23", received: "2026-11-24", lines: [["MILK-1", 200], ["BUTTER-200", 60]] },
      { supplier: 2, made: "2026-11-25", status: "cancelled", lines: [["BAG-L", 100]], note: "Ordered twice by mistake" },
      { supplier: 0, made: "2026-12-10", status: "sent", sent: "2026-12-11", expected: "2026-12-14", lines: [["OIL-5", 48], ["TEA-1", 30]], note: "For the New Year rush" },
      { supplier: 2, made: "2026-12-24", status: "approved", lines: [["TAPE-48", 72], ["BAG-S", 50]] },
      { supplier: 3, made: "2026-12-26", status: "waiting_approval", lines: [["RICE-25", 40], ["LENTIL-10", 24]] },
    ],
    other: [
      ["2026-10-20", "FLOUR-20", -3, "damaged", "Wet bags near the door"], ["2026-11-09", "TEA-1", 2, "returned_by_customer", ""],
      ["2026-11-16", "BUTTER-200", -6, "damaged", "Fridge was off at night"], ["2026-12-01", "SALT-1", -4, "count_correction", "Monthly count"],
      ["2026-12-01", "BAG-L", 3, "count_correction", "Monthly count"], ["2026-12-15", "RICE-25", -2, "returned_to_supplier", "Torn bags"],
      // Order 5 was late, so both were bought in the market, and sold the same day.
      ["2026-12-15", "TEA-1", 12, "urgent_purchase", "Order 5 is late", 20_400], ["2026-12-15", "TEA-1", -12, "sold", ""],
      ["2026-12-17", "OIL-5", 10, "urgent_purchase", "Order 5 is late", 29_500], ["2026-12-17", "OIL-5", -10, "sold", ""],
    ],
  },
  hardware: {
    settings: ["USD", 750, "Asia/Karachi"],
    playbook: null,
    suppliers: [
      ["Atlas Tools", "desk@atlas-tools.example", 4, 200, 30, 30, ""],
      ["Bolt & Co", "Sara, +1 555 0100", 2, 50, 14, 14, "Free delivery above 300"],
      ["Crescent Packaging", "sales@crescent-us.example", 7, 100, 14, 30, ""],
    ],
    products: [
      ["DRILL-18", "Cordless Drill 18 V", "piece", 5, 10, 0, 64.5, 22, 1.5],
      ["HAMMER-16", "Claw Hammer 16 oz", "piece", 8, 20, 0, 9.75, 40, 2],
      ["BOLT-M8", "Bolt M8, box of 100", "box", 15, 30, 1, 11.2, 70, 5],
      ["NUT-M8", "Nut M8, box of 100", "box", 15, 30, 1, 6.4, 90, 5],
      ["SCREW-40", "Wood Screw 40 mm, box of 200", "box", 20, 40, 1, 7.95, 60, 4],
      ["GLOVE-L", "Work Gloves L", "pair", 25, 50, 0, 3.6, 110, 8, [1, 3.9]],
      ["GLUE-500", "Wood Glue 500 ml", "bottle", 10, 24, 1, 5.25, 34, 2],
      ["TAPE-48", "Duct Tape 48 mm", "roll", 12, 36, 2, 4.1, 75, 4], // the same SKU as in the other company, on purpose
    ],
    orders: [
      { supplier: 1, made: "2026-11-10", status: "received", sent: "2026-11-10", received: "2026-11-12", lines: [["BOLT-M8", 30], ["SCREW-40", 40]] },
      { supplier: 0, made: "2026-12-18", status: "sent", sent: "2026-12-18", expected: "2026-12-22", lines: [["GLOVE-L", 50]] },
      { supplier: 0, made: "2026-12-22", status: "waiting_approval", lines: [["DRILL-18", 10], ["HAMMER-16", 20]] },
    ],
    other: [["2026-11-20", "GLUE-500", -2, "damaged", "Dried out"], ["2026-12-05", "NUT-M8", 1, "count_correction", "Yearly count"]],
  },
};
export type SampleName = keyof typeof SAMPLES;

// Every Monday from 5 October to 28 December 2026.
const WEEKS = Array.from({ length: 13 }, (_, w) => new Date(Date.UTC(2026, 9, 5 + 7 * w)).toISOString().slice(0, 10));
const soldIn = (perWeek: number, week: number, product: number) => Math.max(1, Math.round(perWeek * (0.8 + (((week * 3 + product * 5) % 5) / 10))));

function check(orgId: string): void {
  if (!ORG_ID.test(orgId)) throw new Error("A company id is 1 to 64 letters, digits, - or _");
}

async function transaction<T>(query: Query, orgId: string, fn: () => Promise<T>): Promise<T> {
  check(orgId);
  await query("begin");
  try {
    await query("select set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await fn();
    await query("commit");
    return result;
  } catch (error) {
    await query("rollback");
    throw error;
  }
}

async function deleteRows(query: Query, orgId: string): Promise<void> {
  for (const table of TABLES) await query(`delete from public.${table} where org_id = $1`, [orgId]);
}

export const removeCompany = (query: Query, orgId: string): Promise<void> => transaction(query, orgId, () => deleteRows(query, orgId));

// Running it again replaces the company's rows. Whatever people entered since is lost, so scripts/seed.mjs asks first.
export function seedCompany(query: Query, orgId: string, name: SampleName = "grocery"): Promise<Record<string, number>> {
  const s = SAMPLES[name];
  return transaction(query, orgId, async () => {
    await deleteRows(query, orgId);
    await query("insert into public.company_settings (org_id, currency, approval_limit, time_zone, updated_by) values ($1, $2, $3, $4, $5)", [orgId, ...s.settings, SAMPLE_USER]);
    if (s.playbook) await query("insert into public.company_playbooks (org_id, monthly_spending_target, cover_days, reorder_rules, sign_off_steps, updated_by) values ($1, $2, $3, $4, $5, $6)", [orgId, ...s.playbook, SAMPLE_USER]);
    const supplierIds: unknown[] = [];
    for (const row of s.suppliers) {
      const [made] = await query("insert into public.suppliers (org_id, name, contact, delivery_days, minimum_order, return_days, payment_days, note) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id", [orgId, ...row]);
      supplierIds.push(made.id);
    }
    const productIds = new Map<string, unknown>();
    const costs = new Map<string, number>();
    const movements: { sku: string; change: number; reason: string; order_no: number | null; note: string; at: string; paid_total?: number; normal_unit_cost?: number }[] = [];
    for (const [i, [sku, product, unit, point, quantity, supplier, cost, opening, sold, second]] of s.products.entries()) {
      const [made] = await query("insert into public.products (org_id, sku, name, unit, reorder_point, reorder_quantity) values ($1, $2, $3, $4, $5, $6) returning id", [orgId, sku, product, unit, point, quantity]);
      productIds.set(sku, made.id);
      costs.set(`${supplier} ${sku}`, cost);
      if (second) costs.set(`${second[0]} ${sku}`, second[1]);
      for (const [who, price, preferred] of [[supplier, cost, true], ...(second ? [[second[0], second[1], false]] : [])] as [number, number, boolean][]) {
        await query("insert into public.supplier_products (org_id, supplier_id, product_id, unit_cost, preferred) values ($1, $2, $3, $4, $5)", [orgId, supplierIds[who], made.id, price, preferred]);
      }
      movements.push({ sku, change: opening, reason: "opening", order_no: null, note: "", at: "2026-10-01T09:00+05" });
      for (const [week, monday] of WEEKS.entries()) movements.push({ sku, change: -soldIn(sold, week, i), reason: "sold", order_no: null, note: "", at: `${monday}T18:00+05` });
    }
    for (const [i, o] of s.orders.entries()) {
      const at = (day?: string) => (day ? `${day}T10:00+05` : null);
      const by = (when: unknown) => (when ? SAMPLE_USER : null);
      const approved = o.status === "waiting_approval" || o.status === "cancelled" ? null : at(o.made);
      const cancelled = o.status === "cancelled" ? at(o.made) : null;
      await query(
        `insert into public.purchase_orders (org_id, order_no, supplier_id, status, expected_date, note, created_by, created_at, approved_by, approved_at, sent_by, sent_at, received_by, received_at, cancelled_by, cancelled_at, cancel_reason)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [orgId, i + 1, supplierIds[o.supplier], o.status, o.expected ?? o.received ?? null, o.status === "cancelled" ? "" : (o.note ?? ""), SAMPLE_USER, at(o.made), by(approved), approved,
          by(o.sent), at(o.sent), by(o.received), at(o.received), by(cancelled), cancelled, o.status === "cancelled" ? (o.note ?? "") : ""]);
      for (const [sku, quantity] of o.lines) {
        await query("insert into public.purchase_order_lines (org_id, order_no, product_id, quantity, unit_cost) values ($1, $2, $3, $4, $5)", [orgId, i + 1, productIds.get(sku), quantity, costs.get(`${o.supplier} ${sku}`)]);
        if (o.received) movements.push({ sku, change: quantity, reason: "delivery", order_no: i + 1, note: "", at: `${o.received}T11:00+05` });
      }
    }
    for (const [day, sku, change, reason, note, paid] of s.other) {
      const usual = s.products.find((p) => p[0] === sku)![6];
      movements.push({ sku, change, reason, order_no: null, note, at: `${day}T12:00+05`, ...(paid === undefined ? {} : { paid_total: paid, normal_unit_cost: usual }) });
    }
    movements.sort((a, b) => Date.parse(a.at.replace("+05", "+05:00")) - Date.parse(b.at.replace("+05", "+05:00")));
    await query(
      `insert into public.stock_movements (org_id, product_id, change, reason, order_no, note, user_id, at, paid_total, normal_unit_cost)
       select $1, x.product_id, x.change, x.reason, x.order_no, x.note, $2, x.at, x.paid_total, x.normal_unit_cost
       from json_to_recordset($3::json) as x(product_id bigint, change int, reason text, order_no int, note text, at timestamptz, paid_total numeric, normal_unit_cost numeric)`,
      [orgId, SAMPLE_USER, JSON.stringify(movements.map(({ sku, ...m }) => ({ ...m, product_id: productIds.get(sku) })))]);
    return { suppliers: s.suppliers.length, products: s.products.length, orders: s.orders.length, movements: movements.length };
  });
}
