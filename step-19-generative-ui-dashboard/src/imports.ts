// The queries behind an import. As everywhere, each one names the company ($1) itself AND runs under
// row-level security.
import type { ImportRow, RowProblem } from "./csv";
import type { Query, Row } from "./db";
import { recordImportedSales } from "./events";

// Queue messages live for 24 hours on the free plan, first in the queue and then in the dead-letter
// queue. A row still pending after both has no message left.
const STALLED_AFTER = "48 hours";

// The same file again adds every order twice, for example when the model repeats a call whose answer was
// lost. A file counts as imported if any of its rows were saved or still can be.
const SAME_FILE_SQL = `select i.id::text as import_id, i.created_by
from public.imports i
where i.org_id = $1 and i.file_hash = $2 and exists (
  select 1 from public.import_rows r
  where r.org_id = $1 and r.import_id = i.id
    and (r.status = 'done' or (r.status = 'pending' and i.refused_reason is null
                               and i.created_at > now() - interval '${STALLED_AFTER}')))
order by i.created_at desc limit 1`;

export async function startImport(
  query: Query,
  orgId: string,
  input: { importId: string; userId: string; fileHash: string; rows: number[] },
): Promise<{ existing: { import_id: string; created_by: string } | null }> {
  // Two calls with the same file at the same moment: the second waits here until the first is saved.
  await query("select pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))", [orgId, input.fileHash]);
  const [same] = await query(SAME_FILE_SQL, [orgId, input.fileHash]);
  if (same) return { existing: same as { import_id: string; created_by: string } };
  await query("insert into public.imports (org_id, id, created_by, file_hash) values ($1, $2, $3, $4)", [
    orgId, input.importId, input.userId, input.fileHash,
  ]);
  await query(
    "insert into public.import_rows (org_id, import_id, row_number) select $1, $2, n from unnest($3::int[]) as n",
    [orgId, input.importId, input.rows],
  );
  return { existing: null };
}

// Is this really that company's import, started by that person? for share: a refusal waits for this
// transaction, and this one sees every refusal that came before it.
const OWN_IMPORT_SQL = `select refused_reason from public.imports
where org_id = $1 and id = $2 and created_by = $3 for share`;

// Every name in the message is looked up in one query. An exact match wins, as in create_order.
const CUSTOMERS_SQL = `select w.name, c.id::text as id
from unnest($2::text[]) as w(name)
join lateral (select id from public.customers where org_id = $1 and lower(email) = lower(w.name)
              order by (email = w.name) desc, id limit 1) c on true`;
const PRODUCTS_SQL = `select w.name, p.id::text as id
from unnest($2::text[]) as w(name)
join lateral (select id from public.products where org_id = $1 and lower(name) = lower(w.name)
              order by (name = w.name) desc, id limit 1) p on true`;

// THE STEP THAT MAKES A REPEAT HARMLESS. Only rows that are still pending change, and only those come
// back. If the same message is handled twice at once, the second waits and then finds nothing pending.
const CLAIM_SQL = `update public.import_rows r
set status = x.status, problem = x.problem, reason = x.reason
from unnest($3::int[], $4::text[], $5::text[], $6::text[]) as x(row_number, status, problem, reason)
where r.org_id = $1 and r.import_id = $2 and r.row_number = x.row_number and r.status = 'pending'
returning r.row_number, r.status`;

const INSERT_ORDERS_SQL = `insert into public.orders (org_id, customer_id, order_date, import_id, import_row)
select $1, x.customer_id, x.order_date, $2, x.row_number
from unnest($3::int[], $4::bigint[], $5::date[]) as x(row_number, customer_id, order_date)
returning 1`;

// The price in the file is what the customer paid then. Without one, today's catalog price is used.
const INSERT_LINES_SQL = `insert into public.order_items (org_id, order_id, product_id, quantity, unit_price)
select $1, o.id, p.id, x.quantity, coalesce(x.unit_price, p.list_price)
from unnest($3::int[], $4::bigint[], $5::int[], $6::numeric[]) as x(row_number, product_id, quantity, unit_price)
join public.orders o on o.org_id = $1 and o.import_id = $2 and o.import_row = x.row_number
join public.products p on p.org_id = $1 and p.id = x.product_id
returning 1`;

const idsByName = (rows: Row[]) => new Map(rows.map((r) => [String(r.name), String(r.id)]));

async function claim(query: Query, orgId: string, importId: string, rows: { row: number; problem?: string; reason?: string }[]) {
  return query(CLAIM_SQL, [
    orgId, importId, rows.map((r) => r.row), rows.map((r) => (r.reason ? "failed" : "done")),
    rows.map((r) => r.problem ?? null), rows.map((r) => r.reason ?? null),
  ]);
}

export type SaveResult = { outcome: "saved"; done: number; failed: number } | { outcome: "refused" | "unknown_import" };

// Saves one message's rows. It runs in ONE transaction: the marks on import_rows and the orders are
// saved together or not at all.
export async function saveRows(
  query: Query,
  orgId: string,
  from: { importId: string; userId: string },
  checked: (ImportRow | RowProblem)[],
): Promise<SaveResult> {
  const [own] = await query(OWN_IMPORT_SQL, [orgId, from.importId, from.userId]);
  if (!own) return { outcome: "unknown_import" };
  if (own.refused_reason !== null) return { outcome: "refused" };

  const wellFormed = checked.filter((r): r is ImportRow => !("reason" in r));
  const customers = idsByName(await query(CUSTOMERS_SQL, [orgId, [...new Set(wellFormed.map((r) => r.customer_email))]]));
  const products = idsByName(await query(PRODUCTS_SQL, [orgId, [...new Set(wellFormed.map((r) => r.product))]]));

  const good = new Map<number, ImportRow & { customerId: string; productId: string }>();
  // The same words whether the name does not exist or belongs to another company.
  const results = checked.map((r): RowProblem | { row: number } => {
    if ("reason" in r) return r;
    const customerId = customers.get(r.customer_email);
    const productId = products.get(r.product);
    if (!customerId) return { row: r.row, problem: "unknown_customer", reason: `No customer has the email ${JSON.stringify(r.customer_email)}.` };
    if (!productId) return { row: r.row, problem: "unknown_product", reason: `No product is called ${JSON.stringify(r.product)}.` };
    good.set(r.row, { ...r, customerId, productId });
    return { row: r.row };
  });

  const claimed = await claim(query, orgId, from.importId, results);
  const save = claimed.filter((c) => c.status === "done").map((c) => good.get(Number(c.row_number))!);
  if (save.length > 0) {
    const numbers = save.map((r) => r.row);
    await query(INSERT_ORDERS_SQL, [orgId, from.importId, numbers, save.map((r) => r.customerId), save.map((r) => r.order_date)]);
    const lines = await query(INSERT_LINES_SQL, [
      orgId, from.importId, numbers, save.map((r) => r.productId), save.map((r) => r.quantity), save.map((r) => r.unit_price),
    ]);
    // A product deleted between the two queries. Throwing undoes all of it, and the retry sees the new catalog.
    if (lines.length !== save.length) throw new Error("An order would have no line");
    await recordImportedSales(query, orgId, save.map((r) => r.order_date));
  }
  return { outcome: "saved", done: save.length, failed: claimed.length - save.length };
}

// For rows that will not be tried again. Rows that were already saved stay saved.
export async function failRows(query: Query, orgId: string, importId: string, rows: number[], problem: string, reason: string) {
  return (await claim(query, orgId, importId, rows.map((row) => ({ row, problem, reason })))).length;
}

// Stops the whole import. The first reason stays.
export async function refuseImport(query: Query, orgId: string, from: { importId: string; userId: string }, reason: string) {
  await query(
    `update public.imports set refused_reason = $4
where org_id = $1 and id = $2 and created_by = $3 and refused_reason is null`,
    [orgId, from.importId, from.userId, reason],
  );
}

// ---- Status ------------------------------------------------------------------------------
export const MAX_FAILURES_SHOWN = 10;
const MAX_RANGES_SHOWN = 10;

const STATUS_SQL = `select i.id::text as import_id, i.created_at, i.refused_reason,
       i.created_at < now() - interval '${STALLED_AFTER}' as old
from public.imports i
where i.org_id = $1 and i.created_by = $2 and ($3::uuid is null or i.id = $3::uuid)
order by i.created_at desc limit 1`;

const COUNTS_SQL = `select count(*)::int as total,
       count(*) filter (where status = 'done')::int as done,
       count(*) filter (where status = 'failed')::int as failed
from public.import_rows where org_id = $1 and import_id = $2`;

const FAILURES_SQL = `select row_number as row, reason from public.import_rows
where org_id = $1 and import_id = $2 and status = 'failed' order by row_number limit $3`;

const FAILURE_KINDS_SQL = `select problem, count(*)::int as rows from public.import_rows
where org_id = $1 and import_id = $2 and status = 'failed' group by problem order by rows desc, problem`;

// Neighbouring numbers minus their position give the same value, so each run becomes one "51-100".
const PENDING_SQL = `select min(n)::int as first, max(n)::int as last
from (select row_number as n, row_number - row_number() over (order by row_number) as run
      from public.import_rows where org_id = $1 and import_id = $2 and status = 'pending') p
group by run order by 1 limit $3`;

export type ImportStatus = {
  import_id: string;
  started_at: string;
  state: "running" | "finished" | "refused" | "stalled";
  finished: boolean;
  stopped_because: string | null;
  rows_total: number;
  rows_done: number;
  rows_failed: number;
  rows_not_processed: number;
  failure_kinds: { problem: string; rows: number }[];
  failures: { row: number; reason: string }[];
  rows_left: string[];
};

// Only the caller's own imports. null means "not found", also for a colleague's or another company's.
export async function importStatus(query: Query, orgId: string, userId: string, importId?: string): Promise<ImportStatus | null> {
  const [head] = await query(STATUS_SQL, [orgId, userId, importId ?? null]);
  if (!head) return null;
  const [n] = await query(COUNTS_SQL, [orgId, head.import_id]);
  const [total, done, failed] = [Number(n.total), Number(n.done), Number(n.failed)];
  const left = total - done - failed;
  const refused = head.refused_reason !== null;
  const state = refused ? "refused" : left === 0 ? "finished" : head.old ? "stalled" : "running";
  const failures = failed ? await query(FAILURES_SQL, [orgId, head.import_id, MAX_FAILURES_SHOWN]) : [];
  const kinds = failed ? await query(FAILURE_KINDS_SQL, [orgId, head.import_id]) : [];
  // Only useful once nothing more will happen: these are the rows to import again.
  const ranges = left && state !== "running" ? await query(PENDING_SQL, [orgId, head.import_id, MAX_RANGES_SHOWN + 1]) : [];
  const rows_left = ranges.slice(0, MAX_RANGES_SHOWN).map((r) => (r.first === r.last ? `${r.first}` : `${r.first}-${r.last}`));
  if (ranges.length > MAX_RANGES_SHOWN) rows_left.push("and more");
  return {
    import_id: String(head.import_id),
    started_at: new Date(head.created_at as string).toISOString(),
    state,
    finished: state !== "running",
    stopped_because: refused ? String(head.refused_reason) : null,
    rows_total: total,
    rows_done: done,
    rows_failed: failed,
    rows_not_processed: left,
    failure_kinds: kinds as ImportStatus["failure_kinds"],
    failures: failures as ImportStatus["failures"],
    rows_left,
  };
}
