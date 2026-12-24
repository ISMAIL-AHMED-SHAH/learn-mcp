// The queries behind a yearly sales report. The Workflow (src/report-workflow.ts) runs the ones that
// change a report, one per step. As everywhere, each query names the company ($1) itself AND runs under
// row-level security.
import type { Query } from "./db";

export const ORDERS_PER_PAGE = 500;
const MAX_ROWS_PER_LIST = 10;

const KINDS = ["month", "product", "customer"] as const;
type Kind = (typeof KINDS)[number];

export type Line = { label: string; orders: number; units: number; revenue: number };
export type ReportSummary = {
  totals: { orders: number; units: number; revenue: number };
  by_month: Line[];
  top_products: Line[];
  top_customers: Line[];
  products_total: number;
  customers_total: number;
};

// ---- Starting ------------------------------------------------------------------------------

export async function hasOrdersIn(query: Query, orgId: string, year: number): Promise<boolean> {
  const rows = await query(
    `select 1 from public.orders where org_id = $1
     and order_date >= make_date($2::int, 1, 1) and order_date < make_date($2::int + 1, 1, 1) limit 1`,
    [orgId, year],
  );
  return rows.length > 0;
}

// The unique index allows one unfinished report per person and year. Two calls at the same moment: the
// second waits for the first, inserts nothing, and is given the first one's ID.
export async function insertReport(
  query: Query,
  orgId: string,
  input: { id: string; userId: string; year: number },
): Promise<{ existing: ReportRow | null }> {
  const inserted = await query(
    `insert into public.reports (org_id, id, created_by, year) values ($1, $2, $3, $4)
     on conflict (org_id, created_by, year) where state in ('running', 'waiting') do nothing returning 1`,
    [orgId, input.id, input.userId, input.year],
  );
  if (inserted.length === 1) return { existing: null };
  const [row] = await query(
    `select ${REPORT_COLUMNS} from public.reports
     where org_id = $1 and created_by = $2 and year = $3 and state in ('running', 'waiting')`,
    [orgId, input.userId, input.year],
  );
  if (!row) throw new Error("The other report ended a moment ago"); // the next call starts a new one
  return { existing: toReport(row) };
}

// ---- What the Workflow's steps do ------------------------------------------------------------

export type RunKey = { orgId: string; userId: string; reportId: string };

// Is this really that company's report, started by that person? Also fixes which orders the report covers:
// an order added while the pages are being read has a higher ID and is left out of every page.
export async function openRun(query: Query, run: RunKey): Promise<{ year: number; last_order: number } | null> {
  const [row] = await query(
    `update public.reports r set current_step = 'reading orders, page 1'
     where r.org_id = $1 and r.id = $2 and r.created_by = $3 and r.state = 'running'
     returning r.year, (select coalesce(max(id), 0)::float8 from public.orders where org_id = $1) as last_order`,
    [run.orgId, run.reportId, run.userId],
  );
  return row ? { year: Number(row.year), last_order: Number(row.last_order) } : null;
}

type Part = { kind: Kind; key: string; label: string; orders: number; units: number; cents: number };
export type Page = { orders: number; units: number; cents: number; last_id: number; full: boolean; parts: Part[] };

// One page of orders, already added up by the database. The step's saved result is then a few subtotals,
// not hundreds of raw rows. An order is on exactly one page, so the pages can be added together.
// Money is counted in whole cents, so that adding many pages gives no rounding errors.
const PAGE_SQL = `with page as (
  select id, customer_id, order_date from public.orders
  where org_id = $1 and order_date >= make_date($2::int, 1, 1) and order_date < make_date($2::int + 1, 1, 1)
    and id > $3::bigint and id <= $4::bigint
  order by id limit $5
), lines as (
  select o.id as order_id, o.customer_id, o.order_date, i.product_id, i.quantity,
         (i.quantity * i.unit_price * 100)::bigint as cents
  from page o join public.order_items i on i.org_id = $1 and i.order_id = o.id
), sums as (
  select 'page' as kind, '' as key, order_id, quantity, cents from lines
  union all select 'month', to_char(order_date, 'YYYY-MM'), order_id, quantity, cents from lines
  union all select 'product', product_id::text, order_id, quantity, cents from lines
  union all select 'customer', customer_id::text, order_id, quantity, cents from lines
)
select s.kind, s.key, coalesce(p.name, c.name, s.key) as label, count(distinct s.order_id)::int as orders,
       sum(s.quantity)::float8 as units, sum(s.cents)::float8 as cents,
       (select max(id)::float8 from page) as last_id, (select count(*)::int from page) as on_page
from sums s
left join public.products p on s.kind = 'product' and p.org_id = $1 and p.id::text = s.key
left join public.customers c on s.kind = 'customer' and c.org_id = $1 and c.id::text = s.key
group by s.kind, s.key, p.name, c.name order by s.kind, s.key`;

export async function readPage(
  query: Query,
  run: RunKey,
  from: { year: number; after: number; last_order: number; page: number },
): Promise<Page> {
  const rows = await query(PAGE_SQL, [run.orgId, from.year, from.after, from.last_order, ORDERS_PER_PAGE]);
  const all = rows.find((r) => r.kind === "page");
  const full = all !== undefined && Number(all.on_page) === ORDERS_PER_PAGE;
  await query("update public.reports set current_step = $4 where org_id = $1 and id = $2 and created_by = $3 and state = 'running'", [
    run.orgId, run.reportId, run.userId, full ? `reading orders, page ${from.page + 1}` : "computing totals",
  ]);
  return {
    orders: Number(all?.orders ?? 0),
    units: Number(all?.units ?? 0),
    cents: Number(all?.cents ?? 0),
    last_id: Number(all?.last_id ?? from.after),
    full,
    parts: rows.filter((r) => r.kind !== "page").map((r) => ({
      kind: r.kind as Kind, key: String(r.key), label: String(r.label),
      orders: Number(r.orders), units: Number(r.units), cents: Number(r.cents),
    })),
  };
}

// No database, no clock, no chance: the same pages always give the same report.
export function addUp(pages: Page[]): ReportSummary {
  const sums = Object.fromEntries(KINDS.map((k) => [k, new Map<string, Part>()])) as Record<Kind, Map<string, Part>>;
  const totals = { orders: 0, units: 0, cents: 0 };
  for (const page of pages) {
    totals.orders += page.orders;
    totals.units += page.units;
    totals.cents += page.cents;
    for (const part of page.parts) {
      const sum = sums[part.kind].get(part.key);
      if (!sum) sums[part.kind].set(part.key, { ...part });
      else {
        sum.orders += part.orders;
        sum.units += part.units;
        sum.cents += part.cents;
      }
    }
  }
  const line = (p: Part): Line => ({ label: p.label, orders: p.orders, units: p.units, revenue: p.cents / 100 });
  const top = (kind: Kind) =>
    [...sums[kind].values()].sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label)).slice(0, MAX_ROWS_PER_LIST).map(line);
  return {
    totals: { orders: totals.orders, units: totals.units, revenue: totals.cents / 100 },
    by_month: [...sums.month.values()].sort((a, b) => a.key.localeCompare(b.key)).map(line),
    top_products: top("product"),
    top_customers: top("customer"),
    products_total: sums.product.size,
    customers_total: sums.customer.size,
  };
}

const stateOf = async (query: Query, run: RunKey) => {
  const [row] = await query("select state from public.reports where org_id = $1 and id = $2 and created_by = $3", [
    run.orgId, run.reportId, run.userId,
  ]);
  return row ? String(row.state) : null;
};

// Writes to the run's own row, so a second try finds the report already saved and adds nothing.
export async function saveReport(query: Query, run: RunKey, summary: ReportSummary): Promise<boolean> {
  await query(
    `update public.reports set summary = $4::jsonb, state = 'waiting', current_step = 'waiting for approval'
     where org_id = $1 and id = $2 and created_by = $3 and state = 'running'`,
    [run.orgId, run.reportId, run.userId, JSON.stringify(summary)],
  );
  return (await stateOf(query, run)) === "waiting";
}

// The same: a second try finds it published, and the first date and approver stay.
export async function publishReport(query: Query, run: RunKey, approverId: string): Promise<boolean> {
  await query(
    `update public.reports set state = 'published', current_step = 'published', approved_by = $4, published_at = now()
     where org_id = $1 and id = $2 and created_by = $3 and state = 'waiting'`,
    [run.orgId, run.reportId, run.userId, approverId],
  );
  return (await stateOf(query, run)) === "published";
}

export type BadEnd = "refused" | "expired" | "failed";

// Ends a run without publishing. The first end stays, and a published report is never touched.
export async function endReport(query: Query, run: RunKey, state: BadEnd, reason: string): Promise<void> {
  await query(
    `update public.reports set state = $4, ended_reason = $5
     where org_id = $1 and id = $2 and created_by = $3 and state in ('running', 'waiting')`,
    [run.orgId, run.reportId, run.userId, state, reason],
  );
}

// ---- Reading a report --------------------------------------------------------------------------

export type ReportRow = {
  id: string;
  created_by: string;
  year: number;
  state: "running" | "waiting" | "published" | BadEnd;
  current_step: string;
  created_at: string;
  published_at: string | null;
  ended_reason: string | null;
  summary: ReportSummary | null;
};

const REPORT_COLUMNS = "id::text as id, created_by, year, state, current_step, created_at, published_at, ended_reason, summary";
const iso = (v: unknown) => new Date(v as string).toISOString();
const toReport = (r: Record<string, unknown>) =>
  ({ ...r, year: Number(r.year), created_at: iso(r.created_at), published_at: r.published_at ? iso(r.published_at) : null }) as ReportRow;

// Who may see a report: the person who started it, the company's admins (they have to read it before they
// approve it), and everybody in the company once it is published. null means "not found", in every other case.
export async function findReport(
  query: Query,
  orgId: string,
  who: { userId: string; admin: boolean },
  reportId?: string,
): Promise<ReportRow | null> {
  const [row] = await query(
    `select ${REPORT_COLUMNS} from public.reports
     where org_id = $1 and ($4::uuid is null or id = $4::uuid)
       and (created_by = $2 or $3::boolean or state = 'published')
     order by created_at desc limit 1`,
    [orgId, who.userId, who.admin, reportId ?? null],
  );
  return row ? toReport(row) : null;
}
