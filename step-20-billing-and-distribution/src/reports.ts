// The queries behind a sales report. The Workflow (src/report-workflow.ts) runs the ones that
// change a report, one per step. As everywhere, each query names the company ($1) itself AND runs under
// row-level security.
import { ToolError, type Query } from "./db";

export const ORDERS_PER_PAGE = 500;
const MAX_ROWS_PER_LIST = 10;

// Both days are included, as YYYY-MM-DD.
export type Period = { first_day: string; last_day: string };
export const yearOf = (year: number): Period => ({ first_day: `${year}-01-01`, last_day: `${year}-12-31` });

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

export async function hasOrdersIn(query: Query, orgId: string, period: Period): Promise<boolean> {
  const rows = await query(
    "select 1 from public.orders where org_id = $1 and order_date between $2::date and $3::date limit 1",
    [orgId, period.first_day, period.last_day],
  );
  return rows.length > 0;
}

// The insert below returns this one instead of making a second.
export async function hasUnfinishedReport(query: Query, orgId: string, userId: string, period: Period): Promise<boolean> {
  const rows = await query(
    `select 1 from public.reports where org_id = $1 and created_by = $2 and first_day = $3 and last_day = $4
       and state in ('running', 'confirming', 'waiting')`,
    [orgId, userId, period.first_day, period.last_day],
  );
  return rows.length > 0;
}

// The unique index allows one unfinished report per person and period. Two calls at the same moment: the
// second waits for the first, inserts nothing, and is given the first one's ID.
export async function insertReport(
  query: Query,
  orgId: string,
  input: { id: string; userId: string; period: Period },
): Promise<{ row: ReportRow; isNew: boolean }> {
  const { first_day, last_day } = input.period;
  const [inserted] = await query(
    `insert into public.reports (org_id, id, created_by, first_day, last_day) values ($1, $2, $3, $4, $5)
     on conflict (org_id, created_by, first_day, last_day) where state in ('running', 'confirming', 'waiting')
     do nothing returning ${REPORT_COLUMNS}`,
    [orgId, input.id, input.userId, first_day, last_day],
  );
  if (inserted) return { row: toReport(inserted), isNew: true };
  const [row] = await query(
    `select ${REPORT_COLUMNS} from public.reports
     where org_id = $1 and created_by = $2 and first_day = $3 and last_day = $4
       and state in ('running', 'confirming', 'waiting')`,
    [orgId, input.userId, first_day, last_day],
  );
  if (!row) throw new ToolError("The other report ended a moment ago. Make the same call again to start a new one.");
  return { row: toReport(row), isNew: false };
}

// ---- What the Workflow's steps do ------------------------------------------------------------

export type RunKey = { orgId: string; userId: string; reportId: string };

export type Opened = Period & { last_order: number; orders_total: number; needs_answer: boolean };

// Is this really that company's report, started by that person? Also fixes which orders the report covers:
// an order added while the pages are being read has a higher ID and is left out of every page.
// More than a year is big enough to ask first: then the report is "confirming" until its owner answers.
export async function openRun(query: Query, run: RunKey): Promise<Opened | null> {
  const [row] = await query(
    `with size as (
       select coalesce(max(o.id), 0)::float8 as last_order,
              count(*) filter (where o.order_date between r.first_day and r.last_day)::int as orders_total
       from public.reports r left join public.orders o on o.org_id = $1
       where r.org_id = $1 and r.id = $2
     )
     update public.reports r set orders_total = size.orders_total, updated_at = now(),
       state = case when r.last_day >= r.first_day + interval '1 year' then 'confirming' else 'running' end,
       current_step = case when r.last_day >= r.first_day + interval '1 year'
         then 'waiting for the answer about its size' else 'reading orders' end
     from size
     where r.org_id = $1 and r.id = $2 and r.created_by = $3 and r.state in ('running', 'confirming')
     returning r.first_day::text as first_day, r.last_day::text as last_day, r.orders_total, size.last_order,
               r.state = 'confirming' as needs_answer`,
    [run.orgId, run.reportId, run.userId],
  );
  return row
    ? {
        first_day: String(row.first_day), last_day: String(row.last_day),
        last_order: Number(row.last_order), orders_total: Number(row.orders_total), needs_answer: row.needs_answer === true,
      }
    : null;
}

// The owner said yes. false when the report was cancelled in the meantime.
export async function continueRun(query: Query, run: RunKey): Promise<boolean> {
  await query(
    `update public.reports set state = 'running', current_step = 'reading orders', updated_at = now()
     where org_id = $1 and id = $2 and created_by = $3 and state = 'confirming'`,
    [run.orgId, run.reportId, run.userId],
  );
  return (await stateOf(query, run)) === "running";
}

type Part = { kind: Kind; key: string; label: string; orders: number; units: number; cents: number };
export type Page = {
  orders: number; units: number; cents: number; on_page: number; last_id: number; full: boolean; parts: Part[];
};

// One page of orders, already added up by the database. The step's saved result is then a few subtotals,
// not hundreds of raw rows. An order is on exactly one page, so the pages can be added together.
// Money is counted in whole cents, so that adding many pages gives no rounding errors.
const PAGE_SQL = `with page as (
  select id, customer_id, order_date from public.orders
  where org_id = $1 and order_date between $2::date and $3::date
    and id > $4::bigint and id <= $5::bigint
  order by id limit $6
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
  from: Period & { after: number; last_order: number; read_before: number },
): Promise<Page> {
  const rows = await query(PAGE_SQL, [run.orgId, from.first_day, from.last_day, from.after, from.last_order, ORDERS_PER_PAGE]);
  const all = rows.find((r) => r.kind === "page");
  const on_page = Number(all?.on_page ?? 0);
  const full = on_page === ORDERS_PER_PAGE;
  // The progress people see. An absolute number, so a second try does not count a page twice.
  await query(
    `update public.reports set current_step = $4, orders_read = $5, updated_at = now()
     where org_id = $1 and id = $2 and created_by = $3 and state = 'running'`,
    [run.orgId, run.reportId, run.userId, full ? "reading orders" : "computing totals", from.read_before + on_page],
  );
  return {
    orders: Number(all?.orders ?? 0),
    units: Number(all?.units ?? 0),
    cents: Number(all?.cents ?? 0),
    on_page,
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
    `update public.reports set summary = $4::jsonb, state = 'waiting', current_step = 'waiting for approval', updated_at = now()
     where org_id = $1 and id = $2 and created_by = $3 and state = 'running'`,
    [run.orgId, run.reportId, run.userId, JSON.stringify(summary)],
  );
  return (await stateOf(query, run)) === "waiting";
}

// The same: a second try finds it published, and the first date and approver stay.
export async function publishReport(query: Query, run: RunKey, approverId: string): Promise<boolean> {
  await query(
    `update public.reports set state = 'published', current_step = 'published', approved_by = $4, published_at = now(), updated_at = now()
     where org_id = $1 and id = $2 and created_by = $3 and state = 'waiting'`,
    [run.orgId, run.reportId, run.userId, approverId],
  );
  return (await stateOf(query, run)) === "published";
}

export type BadEnd = "refused" | "expired" | "failed" | "cancelled";

// Ends a run without publishing. The first end stays, and a published report is never touched.
export async function endReport(query: Query, run: RunKey, state: BadEnd, reason: string): Promise<void> {
  await query(
    `update public.reports set state = $4, ended_reason = $5, updated_at = now()
     where org_id = $1 and id = $2 and created_by = $3 and state in ('running', 'confirming', 'waiting')`,
    [run.orgId, run.reportId, run.userId, state, reason],
  );
}

// Cancelling a task stops work, so a report whose numbers are ready is left alone. The state is checked and
// changed in one statement: either this comes first and the run can save nothing any more, or it comes too late.
export async function cancelReport(query: Query, orgId: string, reportId: string, reason: string): Promise<boolean> {
  const rows = await query(
    `update public.reports set state = 'cancelled', ended_reason = $3, updated_at = now()
     where org_id = $1 and id = $2 and state in ('running', 'confirming') returning 1`,
    [orgId, reportId, reason],
  );
  return rows.length === 1;
}

// ---- Reading a report --------------------------------------------------------------------------

export type ReportRow = {
  id: string;
  created_by: string;
  first_day: string;
  last_day: string;
  state: "running" | "confirming" | "waiting" | "published" | BadEnd;
  current_step: string;
  orders_total: number | null; // null until the run has counted them
  orders_read: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  ended_reason: string | null;
  summary: ReportSummary | null;
};

const REPORT_COLUMNS = `id::text as id, created_by, first_day::text as first_day, last_day::text as last_day, state, current_step,
  orders_total, orders_read, created_at, updated_at, published_at, ended_reason, summary`;
const iso = (v: unknown) => new Date(v as string).toISOString();
const toReport = (r: Record<string, unknown>) =>
  ({ ...r, created_at: iso(r.created_at), updated_at: iso(r.updated_at), published_at: r.published_at ? iso(r.published_at) : null }) as ReportRow;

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
