// The queries behind list_orders, get_sales_summary and create_order.
// Every query names the company ($1) itself AND runs under row-level security: two guards.
import { ToolError, type Query } from "./db";
import { recordOrderCreated } from "./events";

export type OrderFilters = {
  from_date?: string;
  to_date?: string;
  customer?: string;
  product?: string;
};

export type OrderLine = { product_id: number; product: string; quantity: number; unit_price: number };
export type Order = {
  order_id: number;
  order_date: string;
  customer_id: number;
  customer: string;
  customer_email: string;
  total: number;
  items: OrderLine[];
};

// A cursor marks the last order of a page. It holds no company: that always comes from the token.
export function encodeCursor(order: { order_date: string; order_id: number }): string {
  return btoa(`${order.order_date}|${order.order_id}`);
}

export function decodeCursor(cursor: string): { date: string; id: number } {
  try {
    const match = /^(\d{4}-\d{2}-\d{2})\|(\d{1,15})$/.exec(atob(cursor));
    if (match && !Number.isNaN(Date.parse(match[1]))) return { date: match[1], id: Number(match[2]) };
  } catch {
    // not base64: fall through to the same message
  }
  throw new ToolError("That cursor is not valid. Call list_orders again without a cursor.");
}

// strpos, not LIKE, so a % or _ typed by a user is an ordinary character.
const ORDER_FILTER = `o.org_id = $1
  and ($2::date is null or o.order_date >= $2::date)
  and ($3::date is null or o.order_date <= $3::date)
  and ($4::text is null or exists (
        select 1 from public.customers c
        where c.org_id = $1 and c.id = o.customer_id
          and (strpos(lower(c.name), lower($4)) > 0 or lower(c.email) = lower($4))))
  and ($5::text is null or exists (
        select 1 from public.order_items i
        join public.products p on p.org_id = $1 and p.id = i.product_id
        where i.org_id = $1 and i.order_id = o.id and strpos(lower(p.name), lower($5)) > 0))`;

const filterParams = (orgId: string, f: OrderFilters) => [
  orgId,
  f.from_date ?? null,
  f.to_date ?? null,
  f.customer ?? null,
  f.product ?? null,
];

const COUNT_SQL = `select count(*)::int as n from public.orders o where ${ORDER_FILTER}`;

// Newest first. (order_date, id) is unique, so a page never repeats or skips an order.
const PAGE_SQL = `select o.id::int as order_id, o.order_date::text as order_date,
       cu.id::int as customer_id, cu.name as customer, cu.email as customer_email
from public.orders o
join public.customers cu on cu.org_id = $1 and cu.id = o.customer_id
where ${ORDER_FILTER}
  and ($6::date is null or (o.order_date, o.id) < ($6::date, $7::bigint))
order by o.order_date desc, o.id desc
limit $8`;

const LINES_SQL = `select i.order_id::int as order_id, p.id::int as product_id, p.name as product,
       i.quantity::int as quantity, i.unit_price::float8 as unit_price
from public.order_items i
join public.products p on p.org_id = $1 and p.id = i.product_id
where i.org_id = $1 and i.order_id = any($2::bigint[])
order by i.order_id, p.name`;

const money = (n: number) => Math.round(n * 100) / 100;

async function withLines(query: Query, orgId: string, heads: Omit<Order, "items" | "total">[]) {
  const lines = await query(LINES_SQL, [orgId, heads.map((h) => h.order_id)]);
  return heads.map((head): Order => {
    const items = lines
      .filter((l) => l.order_id === head.order_id)
      .map(({ order_id: _, ...line }) => line as OrderLine);
    return { ...head, total: money(items.reduce((sum, l) => sum + l.quantity * l.unit_price, 0)), items };
  });
}

export async function listOrders(
  query: Query,
  orgId: string,
  filters: OrderFilters,
  limit: number,
  cursor?: string,
) {
  const after = cursor ? decodeCursor(cursor) : null;
  const params = filterParams(orgId, filters);
  const [count] = await query(COUNT_SQL, params);
  // Ask for one extra row to learn whether there is another page.
  const rows = await query(PAGE_SQL, [...params, after?.date ?? null, after?.id ?? null, limit + 1]);
  const heads = rows.slice(0, limit) as Omit<Order, "items" | "total">[];
  const orders = await withLines(query, orgId, heads);
  const last = orders[orders.length - 1];
  return {
    matching_orders: Number(count.n),
    orders,
    next_cursor: rows.length > limit && last ? encodeCursor(last) : null,
  };
}

export const SUMMARY_GROUPS = ["month", "product", "customer", "city", "category"] as const;
export type SummaryGroup = (typeof SUMMARY_GROUPS)[number];

const PERIOD = `o.org_id = $1
  and ($2::date is null or o.order_date >= $2::date)
  and ($3::date is null or o.order_date <= $3::date)`;

const LINES_JOIN = `from public.orders o
join public.order_items oi on oi.org_id = $1 and oi.order_id = o.id`;

const MEASURES = `count(distinct o.id)::int as orders,
       sum(oi.quantity)::int as units,
       round(sum(oi.quantity * oi.unit_price), 2)::float8 as revenue`;

const SUMMARY_SQL: Record<SummaryGroup, string> = {
  month: `select to_char(date_trunc('month', o.order_date), 'YYYY-MM') as label, ${MEASURES}
${LINES_JOIN}
where ${PERIOD}
group by 1 order by 1 desc limit $4`,
  product: `select p.name as label, ${MEASURES}
${LINES_JOIN}
join public.products p on p.org_id = $1 and p.id = oi.product_id
where ${PERIOD}
group by p.id, p.name order by revenue desc, p.name limit $4`,
  customer: `select cu.name as label, ${MEASURES}
${LINES_JOIN}
join public.customers cu on cu.org_id = $1 and cu.id = o.customer_id
where ${PERIOD}
group by cu.id, cu.name order by revenue desc, cu.name limit $4`,
  city: `select cu.city as label, ${MEASURES}
${LINES_JOIN}
join public.customers cu on cu.org_id = $1 and cu.id = o.customer_id
where ${PERIOD}
group by cu.city order by revenue desc, cu.city limit $4`,
  category: `select c.name as label, ${MEASURES}
${LINES_JOIN}
join public.products p on p.org_id = $1 and p.id = oi.product_id
join public.categories c on c.org_id = $1 and c.id = p.category_id
where ${PERIOD}
group by c.id, c.name order by revenue desc, c.name limit $4`,
};

const TOTALS_SQL = `select ${MEASURES}
${LINES_JOIN}
where ${PERIOD}`;

export async function salesTotals(query: Query, orgId: string, period: Pick<OrderFilters, "from_date" | "to_date">) {
  const [totals] = await query(TOTALS_SQL, [orgId, period.from_date ?? null, period.to_date ?? null]);
  return { orders: Number(totals.orders ?? 0), units: Number(totals.units ?? 0), revenue: Number(totals.revenue ?? 0) };
}

export async function salesSummary(
  query: Query,
  orgId: string,
  groupBy: SummaryGroup,
  period: Pick<OrderFilters, "from_date" | "to_date">,
  limit: number,
) {
  const params = [orgId, period.from_date ?? null, period.to_date ?? null];
  const totals = await salesTotals(query, orgId, period);
  const rows = await query(SUMMARY_SQL[groupBy], [...params, limit + 1]);
  return {
    totals,
    rows: rows.slice(0, limit) as { label: string; orders: number; units: number; revenue: number }[],
    truncated: rows.length > limit,
  };
}

export type NewOrder = {
  customer_email: string;
  order_date?: string;
  items: { product: string; quantity: number }[];
  // Set only by submit_draft, from the user's own draft. One draft can make one order.
  draft_id?: string;
};

const CUSTOMER_SQL = `select id::int as id, name, email from public.customers
where org_id = $1 and lower(email) = lower($2)`;

// An exact match wins over a match that differs only in upper or lower case.
const PRODUCT_SQL = `select id::int as id, name, list_price::float8 as unit_price from public.products
where org_id = $1 and lower(name) = lower($2)
order by (name = $2) desc limit 1`;

const INSERT_ORDER_SQL = `insert into public.orders (org_id, customer_id, order_date, draft_id)
values ($1, $2, coalesce($3::date, current_date), $4)
on conflict (org_id, draft_id) do nothing
returning id::int as order_id, order_date::text as order_date, customer_id::int as customer_id`;

// The price is copied from the catalog by the database. The caller cannot choose it.
const INSERT_LINE_SQL = `insert into public.order_items (org_id, order_id, product_id, quantity, unit_price)
select $1, $2, p.id, $4, p.list_price from public.products p
where p.org_id = $1 and p.id = $3
returning product_id`;

const NEW_ORDER_SQL = `select o.id::int as order_id, o.order_date::text as order_date,
       cu.id::int as customer_id, cu.name as customer, cu.email as customer_email
from public.orders o
join public.customers cu on cu.org_id = $1 and cu.id = o.customer_id
where o.org_id = $1 and o.id = $2`;

const DRAFT_ORDER_SQL = `select id::int as order_id from public.orders where org_id = $1 and draft_id = $2`;

async function readOrder(query: Query, orgId: string, orderId: unknown): Promise<Order> {
  const heads = await query(NEW_ORDER_SQL, [orgId, orderId]);
  const [order] = await withLines(query, orgId, heads as Omit<Order, "items" | "total">[]);
  return order;
}

// The order a draft already became, or null. A submit whose answer was lost finds it here.
export async function orderOfDraft(query: Query, orgId: string, draftId: string): Promise<Order | null> {
  const [saved] = await query(DRAFT_ORDER_SQL, [orgId, draftId]);
  return saved ? readOrder(query, orgId, saved.order_id) : null;
}

// What an order would be, without saving anything: the person sees this before they confirm it.
// "Not found" reads the same whether a row is missing or belongs to another company.
export async function priceOrder(query: Query, orgId: string, input: NewOrder) {
  const [customer] = await query(CUSTOMER_SQL, [orgId, input.customer_email]);
  if (!customer) {
    throw new ToolError(
      `Customer not found: "${input.customer_email}". Use list_orders to look up a customer's email.`,
    );
  }
  const lines: { productId: number; product: string; quantity: number; unit_price: number }[] = [];
  for (const item of input.items) {
    const [product] = await query(PRODUCT_SQL, [orgId, item.product]);
    if (!product) {
      throw new ToolError(
        `Product not found: "${item.product}". Use get_sales_summary with group_by "product" to see product names.`,
      );
    }
    if (lines.some((l) => l.productId === product.id)) {
      throw new ToolError(`"${String(product.name)}" is listed twice. Put the whole quantity on one line.`);
    }
    lines.push({ productId: Number(product.id), product: String(product.name), quantity: item.quantity, unit_price: Number(product.unit_price) });
  }
  const total = Math.round(lines.reduce((sum, l) => sum + l.quantity * l.unit_price, 0) * 100) / 100;
  return { customerId: Number(customer.id), customer: String(customer.name), customer_email: String(customer.email), lines, total };
}

// Runs inside forTenant's transaction, so any throw leaves no half-written order and no event.
export async function createOrder(query: Query, orgId: string, input: NewOrder): Promise<Order> {
  const { customerId, lines } = await priceOrder(query, orgId, input);
  const [order] = await query(INSERT_ORDER_SQL, [orgId, customerId, input.order_date ?? null, input.draft_id ?? null]);
  if (!order) {
    // Another submit of the same draft saved it a moment ago. The insert waited for it to finish.
    const saved = input.draft_id ? await orderOfDraft(query, orgId, input.draft_id) : null;
    if (saved) return saved;
    throw new ToolError("The order was not saved. Try again.");
  }
  for (const line of lines) {
    const inserted = await query(INSERT_LINE_SQL, [orgId, order.order_id, line.productId, line.quantity]);
    if (inserted.length !== 1) throw new ToolError("A product changed while saving. Try again.");
  }
  const saved = await readOrder(query, orgId, order.order_id);
  // Last, and in this same transaction: the order and its event are saved together or not at all.
  await recordOrderCreated(query, orgId, saved);
  return saved;
}
