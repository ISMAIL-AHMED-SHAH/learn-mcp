// Stock: what is there, and every change of it. Each query names the company ($1) AND runs under row-level security.
import { ToolError, type Query } from "./db";
import type { StockRow } from "./shapes";

export const SKU = /^[A-Z0-9][A-Z0-9._-]{0,29}$/;

// One row per product, with its numbers worked out. Used by the table, the form and the dashboard, so that
// "running low" means the same thing on every screen.
export const STOCK = `stock as (
  select p.id, p.sku, p.name as product, p.unit, p.reorder_point, p.reorder_quantity,
         coalesce(m.total, 0)::int as in_stock, coalesce(o.total, 0)::int as on_order,
         case when coalesce(m.total, 0) = 0 then 'out' when coalesce(m.total, 0) <= p.reorder_point then 'low' else 'ok' end as status,
         s.name as supplier, sp.unit_cost::float8 as unit_cost,
         (coalesce(m.total, 0) * coalesce(sp.unit_cost, 0))::float8 as value
  from public.products p
  left join (select product_id, sum(change) as total from public.stock_movements where org_id = $1 group by product_id) m on m.product_id = p.id
  left join (select l.product_id, sum(l.quantity) as total
             from public.purchase_order_lines l join public.purchase_orders po on po.org_id = l.org_id and po.order_no = l.order_no
             where l.org_id = $1 and po.status in ('waiting_approval', 'approved', 'sent') group by l.product_id) o on o.product_id = p.id
  left join public.supplier_products sp on sp.org_id = p.org_id and sp.product_id = p.id and sp.preferred
  left join public.suppliers s on s.org_id = sp.org_id and s.id = sp.supplier_id
  where p.org_id = $1)`;
export const STOCK_COLUMNS = "sku, product, unit, in_stock, on_order, reorder_point, reorder_quantity, status, supplier, unit_cost, value";

// A % or _ that somebody typed is a character and not a wildcard.
export const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

export type StockFilter = { search?: string; supplier?: string; show: "all" | "running_low" };

export async function listStock(query: Query, orgId: string, filter: StockFilter, limit: number, cursor?: string) {
  const where = `($2::text is null or sku ilike $2 or product ilike $2) and ($3::text is null or supplier ilike $3)`;
  const low = "status <> 'ok'";
  const params = [orgId, filter.search ? like(filter.search) : null, filter.supplier ? like(filter.supplier) : null];
  const only = filter.show === "running_low" ? `and ${low}` : "";
  const [count] = await query(
    `with ${STOCK} select count(*)::int as products, (count(*) filter (where ${low}))::int as running_low from stock where ${where} ${only}`, params);
  const rows = (await query(
    `with ${STOCK} select ${STOCK_COLUMNS} from stock where ${where} ${only} and ($4::text is null or sku > $4) order by sku limit $5`,
    [...params, cursor ?? null, limit + 1])) as StockRow[];
  const products = rows.slice(0, limit);
  return {
    show: filter.show, matching_products: Number(count.products), running_low: Number(count.running_low), products,
    next_cursor: rows.length > limit ? products[limit - 1].sku : null,
  };
}

export async function hasProducts(query: Query, orgId: string): Promise<boolean> {
  return (await query("select 1 from public.products where org_id = $1 limit 1", [orgId])).length > 0;
}

export async function stockOf(query: Query, orgId: string, sku: string): Promise<StockRow> {
  const [row] = await query(`with ${STOCK} select ${STOCK_COLUMNS} from stock where sku = $2`, [orgId, sku]);
  return row as StockRow;
}

export type FoundProduct = { id: string; sku: string; product: string; unit: string; reorder_point: number };

// People say "basmati rice", and the model may send the SKU. Both are accepted, in any case. The answer keeps the order.
export async function findProducts(query: Query, orgId: string, asked: string[]): Promise<(FoundProduct | null)[]> {
  const wanted = asked.map((a) => a.toLowerCase());
  const rows = (await query(
    "select id, sku, name as product, unit, reorder_point from public.products where org_id = $1 and (lower(sku) = any($2::text[]) or lower(name) = any($2::text[]))",
    [orgId, wanted])) as FoundProduct[];
  // The SKU first: a product could be NAMED like another one's SKU.
  return wanted.map((w) => rows.find((r) => r.sku.toLowerCase() === w) ?? rows.find((r) => r.product.toLowerCase() === w) ?? null);
}
// "UHT milk" is not the full name "UHT Milk 1 L". The answer names up to three products that share the most words, so
// that one more call is enough. Only their SKUs: a name was typed by people, and an error text is not marked as data.
export async function closest(query: Query, orgId: string, asked: string): Promise<string> {
  const words = [...new Set(asked.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2))].slice(0, 8).map(like);
  if (!words.length) return "";
  const rows = await query(
    `select sku from (select p.sku, (select count(*) from unnest($2::text[]) w where p.name ilike w or p.sku ilike w) as hits from public.products p where p.org_id = $1) x
     where hits > 0 order by hits desc, sku limit 3`, [orgId, words]);
  return rows.length ? ` Close to it, by SKU: ${rows.map((r) => r.sku).join(", ")}.` : "";
}
export async function findProduct(query: Query, orgId: string, asked: string): Promise<FoundProduct> {
  const [found] = await findProducts(query, orgId, [asked]);
  if (!found) throw new ToolError(`No product with the SKU or full name "${asked}".${await closest(query, orgId, asked)} Search for it with show_stock. Nothing was changed.`);
  return found;
}

// Person's words -> which way the stock goes. The server chooses the sign, so a model cannot add what was sold.
export const CHANGES = {
  sold: -1, damaged: -1, returned_by_customer: 1, returned_to_supplier: -1, urgent_purchase: 1,
} as const;
export type ChangeReason = keyof typeof CHANGES;

export type NewMovement = { product: string; note: string; paid_total?: number } & ({ reason: ChangeReason; quantity: number } | { reason: "count_correction"; counted: number });

export async function recordMovement(query: Query, who: { orgId: string; userId: string }, input: NewMovement) {
  const product = await findProduct(query, who.orgId, input.product);
  const before = await lockStock(query, who.orgId, product.id);
  const change = input.reason === "count_correction" ? input.counted - before : CHANGES[input.reason] * input.quantity;
  const after = before + change;
  if (change === 0) throw new ToolError(`The stock of ${product.product} is already ${before}, so there is nothing to correct.`);
  if (after < 0) {
    throw new ToolError(`There are only ${before} ${product.unit} of ${product.product} in stock, so ${-change} cannot leave. Nothing was changed. If the shelf says otherwise, count it and record a count_correction first.`);
  }
  const normal = input.reason === "urgent_purchase" ? await normalCost(query, who.orgId, product.id) : null;
  await addMovement(query, who, { product_id: product.id, change, reason: input.reason, order_no: null, note: input.note, paid_total: input.paid_total ?? null, normal_unit_cost: normal });
  // Counted in cents, because 0.1 + 0.2 is not 0.3 here.
  const paid_more = input.paid_total === undefined || normal === null ? null : (Math.round(input.paid_total * 100) - Math.round(normal * 100) * change) / 100;
  return { sku: product.sku, product: product.product, unit: product.unit, change, in_stock: after, reorder_point: product.reorder_point, status: statusOf(after, product.reorder_point), paid_more };
}

// What one unit costs today from the preferred supplier. null when the product has none, so there is nothing to compare with.
async function normalCost(query: Query, orgId: string, productId: string): Promise<number | null> {
  const [row] = await query("select unit_cost::float8 as cost from public.supplier_products where org_id = $1 and product_id = $2 and preferred", [orgId, productId]);
  return row ? Number(row.cost) : null;
}

export const statusOf = (stock: number, point: number): StockRow["status"] => (stock === 0 ? "out" : stock <= point ? "low" : "ok");

// Two people sell the last box at the same moment. The first one locks the product's row, the second one waits here and
// then reads a sum that already includes the first sale. The sum is a query of its own: one that started before the
// wait would still see the old movements.
export async function lockStock(query: Query, orgId: string, productId: string): Promise<number> {
  await query("select 1 from public.products where org_id = $1 and id = $2 for update", [orgId, productId]);
  const [row] = await query("select coalesce(sum(change), 0)::int as stock from public.stock_movements where org_id = $1 and product_id = $2", [orgId, productId]);
  return Number(row.stock);
}

export const addMovement = (
  query: Query, who: { orgId: string; userId: string },
  m: { product_id: string; change: number; reason: string; order_no: number | null; note: string; paid_total?: number | null; normal_unit_cost?: number | null },
) =>
  query("insert into public.stock_movements (org_id, product_id, change, reason, order_no, note, user_id, paid_total, normal_unit_cost) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
    who.orgId, m.product_id, m.change, m.reason, m.order_no, m.note, who.userId, m.paid_total ?? null, m.normal_unit_cost ?? null,
  ]);

export type MovementFilter = { product?: string; reason?: string; from_date?: string; to_date?: string };

export async function listMovements(query: Query, orgId: string, zone: string, filter: MovementFilter, limit: number, cursor?: string) {
  const product = filter.product ? await findProduct(query, orgId, filter.product) : null;
  const from = `from public.stock_movements m join public.products p on p.org_id = m.org_id and p.id = m.product_id
    where m.org_id = $1 and ($2::bigint is null or m.product_id = $2) and ($3::text is null or m.reason = $3)
      and ($4::date is null or m.at >= ($4::date)::timestamp at time zone $6) and ($5::date is null or m.at < ($5::date + 1)::timestamp at time zone $6)`;
  const params = [orgId, product?.id ?? null, filter.reason ?? null, filter.from_date ?? null, filter.to_date ?? null, zone];
  const [count] = await query(`select count(*)::int as n, coalesce(sum(m.change), 0)::int as net ${from}`, params);
  // The cursor is "time~id" of the last row, because rows can be written with the same time.
  const [at, id] = cursor ? cursor.split("~") : [null, null];
  const rows = await query(
    `select to_char(m.at at time zone $6, 'YYYY-MM-DD HH24:MI') as at, p.sku, p.name as product, m.change, m.reason, m.order_no, m.paid_total::float8 as paid_total, m.note, m.user_id,
            to_char(m.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '~' || m.id as cursor
     ${from} and ($7::timestamptz is null or (m.at, m.id) < ($7::timestamptz, $8::bigint)) order by m.at desc, m.id desc limit $9`,
    [...params, at, id, limit + 1]);
  const page = rows.slice(0, limit);
  return { matching_movements: Number(count.n), net_change: Number(count.net), rows: page, next_cursor: rows.length > limit ? String(page[limit - 1].cursor) : null };
}
