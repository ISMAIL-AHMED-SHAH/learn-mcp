// Purchase orders. Each query names the company ($1) AND runs under row-level security.
//
//   waiting_approval -> approved -> sent -> received
//   every state before received -> cancelled
//
// Only this file changes a status, and each change says in its "where" which state it starts from. So two managers
// who press yes at the same moment cannot both approve, and a cancelled order cannot be received.
import { ToolError, type Query } from "./db";
import { settingsOf } from "./settings";
import type { OrderRow, OrderStatus } from "./shapes";
import { addMovement, findProducts, like, lockStock } from "./stock";

type Person = { orgId: string; userId: string };
export type OrderItem = { sku: string; quantity: number };
export type OrderPlan = { supplier: string | null; items: OrderItem[]; expected_date?: string | null; note?: string };
export const MAX_ORDER_TOTAL = 1_000_000_000;

export const cents = (n: number) => Math.round(n * 100) / 100;

export async function findSupplier(query: Query, orgId: string, name: string) {
  const [row] = await query(
    "select id, name, contact, delivery_days, minimum_order::float8 as minimum_order from public.suppliers where org_id = $1 and lower(name) = lower($2)", [orgId, name]);
  return row as { id: string; name: string; contact: string; delivery_days: number; minimum_order: number } | undefined;
}

// An order with today's costs, and everything that is wrong with it. The draft, the form and the saving all use this,
// so the user is never shown another total than the one that is saved.
export async function planOrder(query: Query, orgId: string, plan: OrderPlan) {
  const { approval_limit, currency } = await settingsOf(query, orgId);
  const problems: string[] = [];
  const warnings: string[] = [];
  const supplier = plan.supplier ? await findSupplier(query, orgId, plan.supplier) : undefined;
  if (!plan.supplier) problems.push("No supplier yet.");
  else if (!supplier) problems.push(`There is no supplier called "${plan.supplier}".`);
  if (plan.items.length === 0) problems.push("No products yet.");
  const products = await findProducts(query, orgId, plan.items.map((i) => i.sku));
  const costs = supplier
    ? await query("select product_id, unit_cost::float8 as unit_cost from public.supplier_products where org_id = $1 and supplier_id = $2", [orgId, supplier.id])
    : [];
  const lines = plan.items.map(({ sku, quantity }, n) => {
    const product = products[n];
    const cost = product && costs.find((c) => c.product_id === product.id);
    if (!product) problems.push(`There is no product ${sku}.`);
    else if (supplier && !cost) problems.push(`${supplier.name} does not sell ${product.product} (${product.sku}).`);
    return { id: product?.id ?? "", sku: product?.sku ?? sku, product: product?.product ?? sku, unit: product?.unit ?? "", quantity, unit_cost: cost ? Number(cost.unit_cost) : null };
  });
  const total = cents(lines.reduce((sum, l) => sum + l.quantity * (l.unit_cost ?? 0), 0));
  if (total > MAX_ORDER_TOTAL) problems.push("The total is too large to be right. Check the quantities.");
  if (supplier && problems.length === 0 && total < supplier.minimum_order) {
    warnings.push(`${supplier.name} asks for at least ${supplier.minimum_order} ${currency} per order, and this is ${total}.`);
  }
  return { supplier: supplier ?? null, lines, total, currency, approval_limit, needs_approval: total > approval_limit, problems, warnings };
}

export const orderOfDraft = async (query: Query, orgId: string, draftId: string): Promise<number | null> => {
  const [row] = await query("select order_no from public.purchase_orders where org_id = $1 and draft_id = $2", [orgId, draftId]);
  return row ? Number(row.order_no) : null;
};

// The limit is compared HERE, with the total of this moment, and never by the model.
export async function createOrder(query: Query, who: Person, input: OrderPlan & { draft_id?: string }): Promise<number> {
  const plan = await planOrder(query, who.orgId, input);
  if (plan.problems.length || !plan.supplier) throw new ToolError(`Not saved. ${plan.problems.join(" ")}`);
  // One order at a time per company gets its number, so numbers have no doubles and no gaps.
  await query("select pg_advisory_xact_lock(hashtextextended('purchase_order:' || $1, 0))", [who.orgId]);
  const [row] = await query(
    `insert into public.purchase_orders (org_id, order_no, supplier_id, status, expected_date, note, draft_id, created_by, approved_at)
     select $1, coalesce(max(order_no), 0) + 1, $2::bigint, $3::text, $4::date, $5::text, $6::uuid, $7::text, case when $3::text = 'approved' then clock_timestamp() end
     from public.purchase_orders where org_id = $1 returning order_no`,
    [who.orgId, plan.supplier.id, plan.needs_approval ? "waiting_approval" : "approved", input.expected_date ?? null, input.note ?? "", input.draft_id ?? null, who.userId]);
  await query(
    `insert into public.purchase_order_lines (org_id, order_no, product_id, quantity, unit_cost)
     select $1, $2, * from unnest($3::bigint[], $4::int[], $5::numeric[])`,
    [who.orgId, row.order_no, plan.lines.map((l) => l.id), plan.lines.map((l) => l.quantity), plan.lines.map((l) => l.unit_cost)]);
  return Number(row.order_no);
}

const TOTALS = `(select l.order_no, sum(l.quantity * l.unit_cost)::float8 as total, count(*)::int as products
  from public.purchase_order_lines l where l.org_id = $1 group by l.order_no)`;
const LATE = (today: string) => `(o.status = 'sent' and o.expected_date < ${today}::date)`;

export type OrderFilter = { status?: OrderStatus | "open" | "late"; supplier?: string; product?: string };

export async function listOrders(query: Query, orgId: string, now: { today: string; zone: string }, filter: OrderFilter, limit: number, cursor?: number) {
  const [product] = filter.product ? await findProducts(query, orgId, [filter.product]) : [undefined];
  if (product === null) throw new ToolError(`No product with the SKU or full name "${filter.product}". Search for it with show_stock.`);
  const from = `from public.purchase_orders o join public.suppliers s on s.org_id = o.org_id and s.id = o.supplier_id join ${TOTALS} t on t.order_no = o.order_no
    where o.org_id = $1 and case $3::text when 'open' then o.status in ('waiting_approval', 'approved', 'sent') when 'late' then ${LATE("$2")} else $3 is null or o.status = $3 end
      and ($4::text is null or s.name ilike $4)
      and ($5::bigint is null or exists (select 1 from public.purchase_order_lines l where l.org_id = o.org_id and l.order_no = o.order_no and l.product_id = $5))`;
  const params = [orgId, now.today, filter.status ?? null, filter.supplier ? like(filter.supplier) : null, product?.id ?? null];
  const [count] = await query(`select count(*)::int as n ${from}`, params);
  const rows = (await query(
    `select o.order_no, s.name as supplier, o.status, t.total, t.products, to_char(o.created_at at time zone $8, 'YYYY-MM-DD') as created_on,
            to_char(o.expected_date, 'YYYY-MM-DD') as expected_date, coalesce(${LATE("$2")}, false) as late
     ${from} and ($6::int is null or o.order_no < $6) order by o.order_no desc limit $7`, [...params, cursor ?? null, limit + 1, now.zone])) as OrderRow[];
  const orders = rows.slice(0, limit).map((o) => ({ ...o, total: cents(o.total) }));
  return { matching_orders: Number(count.n), orders, next_cursor: rows.length > limit ? String(orders[limit - 1].order_no) : null };
}

const stamp = (column: string) => `to_char(o.${column} at time zone $3, 'YYYY-MM-DD HH24:MI') as ${column}`;

export async function readOrder(query: Query, orgId: string, orderNo: number) {
  const settings = await settingsOf(query, orgId);
  const [o] = await query(
    `select o.order_no, o.status, o.note, o.cancel_reason, s.name as supplier, s.contact, s.delivery_days, to_char(o.expected_date, 'YYYY-MM-DD') as expected_date,
            o.created_by, o.approved_by, o.sent_by, o.received_by, o.cancelled_by,
            ${["created_at", "approved_at", "sent_at", "received_at", "cancelled_at"].map(stamp).join(", ")},
            coalesce(o.status = 'sent' and o.expected_date < (now() at time zone $3)::date, false) as late
     from public.purchase_orders o join public.suppliers s on s.org_id = o.org_id and s.id = o.supplier_id
     where o.org_id = $1 and o.order_no = $2`, [orgId, orderNo, settings.time_zone]);
  if (!o) throw new ToolError(`There is no purchase order #${orderNo}. See the numbers with list_purchase_orders.`);
  const lines = (await query(
    `select p.id, p.sku, p.name as product, p.unit, l.quantity, l.unit_cost::float8 as unit_cost, (l.quantity * l.unit_cost)::float8 as line_total
     from public.purchase_order_lines l join public.products p on p.org_id = l.org_id and p.id = l.product_id
     where l.org_id = $1 and l.order_no = $2 order by p.sku`, [orgId, orderNo])) as
    { id: string; sku: string; product: string; unit: string; quantity: number; unit_cost: number; line_total: number }[];
  return {
    ...(o as { status: OrderStatus } & Record<"supplier" | "contact" | "note" | "cancel_reason" | "created_at" | "created_by", string>
      & Record<"expected_date" | "approved_at" | "approved_by" | "sent_at" | "sent_by" | "received_at" | "received_by" | "cancelled_at" | "cancelled_by", string | null>),
    order_no: orderNo, late: o.late === true, delivery_days: Number(o.delivery_days), settings, lines, total: cents(lines.reduce((sum, l) => sum + l.line_total, 0)),
  };
}
export type OrderDetails = Awaited<ReturnType<typeof readOrder>>;

const IS_NOW: Record<OrderStatus, string> = {
  waiting_approval: "is still waiting for a manager's approval",
  approved: "is approved, but nobody said yet that it was sent to the supplier",
  sent: "was already sent to the supplier",
  received: "was already received",
  cancelled: "was cancelled",
};
export const inTheWay = (o: Pick<OrderDetails, "order_no" | "status">, wanted: string) =>
  new ToolError(`Order #${o.order_no} ${IS_NOW[o.status]}, so it cannot be ${wanted}. Nothing was changed.`);

// true: this call changed it. The caller has read the order before, so false means that somebody else was faster.
async function change(query: Query, who: Person, orderNo: number, from: OrderStatus[], to: OrderStatus, extra = "", values: unknown[] = []): Promise<void> {
  const rows = await query(
    `update public.purchase_orders o set status = '${to}', ${to}_by = $3, ${to}_at = clock_timestamp()${extra}
     where o.org_id = $1 and o.order_no = $2 and o.status = any($4::text[]) returning 1`, [who.orgId, orderNo, who.userId, from, ...values]);
  if (rows.length === 0) throw inTheWay(await readOrder(query, who.orgId, orderNo), to);
}

export const approveOrder = (query: Query, who: Person, orderNo: number) => change(query, who, orderNo, ["waiting_approval"], "approved");

export const cancelOrder = (query: Query, who: Person, orderNo: number, reason: string) =>
  change(query, who, orderNo, ["waiting_approval", "approved", "sent"], "cancelled", ", cancel_reason = $5", [reason]);

export const markSent = (query: Query, who: Person, orderNo: number) =>
  change(query, who, orderNo, ["approved"], "sent",
    `, expected_date = coalesce(o.expected_date, (now() at time zone coalesce((select time_zone from public.company_settings where org_id = $1), 'UTC'))::date
       + (select delivery_days from public.suppliers s where s.org_id = o.org_id and s.id = o.supplier_id))`);

// The order and all its movements are one transaction: the stock never grows without the order being closed.
export async function receiveOrder(query: Query, who: Person, orderNo: number): Promise<void> {
  await change(query, who, orderNo, ["sent"], "received");
  const { lines } = await readOrder(query, who.orgId, orderNo);
  // Always in the same order, so two deliveries at once cannot wait for each other for ever.
  for (const line of [...lines].sort((a, b) => Number(a.id) - Number(b.id))) {
    await lockStock(query, who.orgId, line.id);
    await addMovement(query, who, { product_id: line.id, change: line.quantity, reason: "delivery", order_no: orderNo, note: "" });
  }
}
