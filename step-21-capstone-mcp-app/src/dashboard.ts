// The numbers of the dashboard. The model chooses blocks and a period. Every number is worked out here.
import { ToolError, type Query } from "./db";
import { draftView } from "./draft";
import { listOrders } from "./orders";
import { settingsOf, todayIn } from "./settings";
import type { Block, BlockName, Dashboard, StockRow } from "./shapes";
import { STOCK, STOCK_COLUMNS } from "./stock";
import type { Draft } from "./user-state";

export const PERIODS = ["this_month", "last_month", "last_30_days", "last_90_days"] as const;
export type PeriodName = (typeof PERIODS)[number];
export type Days = { from_date: string; to_date: string };
export const MAX_BLOCKS = 4;
const ROWS = 10;
const BARS = 8;

const DAY = 86_400_000;
const add = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const length = (d: Days) => Math.round((Date.parse(d.to_date) - Date.parse(d.from_date)) / DAY) + 1;

export function periodOf(today: string, asked: PeriodName | Days): Days & { name: string; compared_with: Days } {
  const month = (day: string, back: number) => {
    const [y, m] = day.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
  };
  const before = (d: Days) => ({ from_date: add(d.from_date, -length(d)), to_date: add(d.from_date, -1) });
  if (typeof asked !== "string") return { name: "Chosen days", ...asked, compared_with: before(asked) };
  if (asked === "this_month") {
    const now = { from_date: month(today, 0), to_date: today };
    // The first 12 days are compared with the first 12 days of the month before, or the new month always looks bad.
    const start = month(today, 1);
    const last = add(month(today, 0), -1);
    const same = add(start, length(now) - 1);
    return { name: "This month so far", ...now, compared_with: { from_date: start, to_date: same > last ? last : same } };
  }
  if (asked === "last_month") {
    return {
      name: "Last month", from_date: month(today, 1), to_date: add(month(today, 0), -1),
      compared_with: { from_date: month(today, 2), to_date: add(month(today, 1), -1) },
    };
  }
  const now = { from_date: add(today, asked === "last_30_days" ? -29 : -89), to_date: today };
  return { name: asked === "last_30_days" ? "Last 30 days" : "Last 90 days", ...now, compared_with: before(now) };
}

const inDays = (from: string, to: string, zone: string) => `m.at >= (${from}::date)::timestamp at time zone ${zone} and m.at < (${to}::date + 1)::timestamp at time zone ${zone}`;

async function soldIn(query: Query, orgId: string, zone: string, days: Days): Promise<number> {
  const [row] = await query(`select coalesce(-sum(m.change), 0)::int as units from public.stock_movements m where m.org_id = $1 and m.reason = 'sold' and ${inDays("$2", "$3", "$4")}`,
    [orgId, days.from_date, days.to_date, zone]);
  return Number(row.units);
}

export async function readDashboard(query: Query, orgId: string, draft: Draft | null, blocks: BlockName[], asked: PeriodName | Days): Promise<Dashboard> {
  const { currency, time_zone: zone } = await settingsOf(query, orgId);
  const today = await todayIn(query, zone);
  const period = periodOf(today, asked);
  if (length(period) > 366) throw new ToolError("A period can be at most 366 days long.");
  const now = { today, zone };

  const make: { [Name in BlockName]: () => Promise<Extract<Block, { show: Name }>> } = {
    async kpis() {
      const [stock] = await query(
        `with ${STOCK} select coalesce(sum(value), 0)::float8 as stock_value, count(*)::int as products, (count(*) filter (where status <> 'ok'))::int as running_low,
           (count(*) filter (where status = 'out'))::int as out_of_stock from stock`, [orgId]);
      const [orders] = await query(
        `select (count(*) filter (where o.status = 'waiting_approval'))::int as waiting_approval, (count(*) filter (where o.status = 'sent' and o.expected_date < $2::date))::int as late_deliveries,
           coalesce(sum((select sum(l.quantity * l.unit_cost) from public.purchase_order_lines l where l.org_id = o.org_id and l.order_no = o.order_no)), 0)::float8 as open_orders_value
         from public.purchase_orders o where o.org_id = $1 and o.status in ('waiting_approval', 'approved', 'sent')`, [orgId, today]);
      const units_sold = await soldIn(query, orgId, zone, period);
      const units_sold_before = await soldIn(query, orgId, zone, period.compared_with);
      return {
        show: "kpis", stock_value: Number(stock.stock_value), products: Number(stock.products), running_low: Number(stock.running_low), out_of_stock: Number(stock.out_of_stock),
        waiting_approval: Number(orders.waiting_approval), late_deliveries: Number(orders.late_deliveries), open_orders_value: Number(orders.open_orders_value),
        units_sold, units_sold_before, change_percent: units_sold_before === 0 ? null : Math.round(((units_sold - units_sold_before) / units_sold_before) * 1000) / 10,
      };
    },
    async running_low() {
      const [count] = await query(`with ${STOCK} select count(*)::int as n from stock where status <> 'ok'`, [orgId]);
      const rows = (await query(`with ${STOCK} select ${STOCK_COLUMNS} from stock where status <> 'ok' order by in_stock::float8 / greatest(reorder_point, 1), sku limit $2`, [orgId, ROWS])) as StockRow[];
      return { show: "running_low", matching_products: Number(count.n), rows };
    },
    // Six months up to the end of the period, also the empty ones: a gap in a chart is an answer too.
    async sold_by_month() {
      const rows = await query(
        `select to_char(d.month, 'YYYY-MM') as label, coalesce(-sum(m.change), 0)::int as value
         from generate_series(date_trunc('month', $2::date::timestamp) - interval '5 months', date_trunc('month', $2::date::timestamp), interval '1 month') as d(month)
         left join public.stock_movements m on m.org_id = $1 and m.reason = 'sold' and m.at >= d.month at time zone $3
           and m.at < least(d.month + interval '1 month', $2::date::timestamp + interval '1 day') at time zone $3
         group by d.month order by d.month`, [orgId, period.to_date, zone]);
      return { show: "sold_by_month", rows: rows as { label: string; value: number }[] };
    },
    async top_products() {
      const rows = (await query(
        `select p.name as label, (-sum(m.change))::int as value from public.stock_movements m join public.products p on p.org_id = m.org_id and p.id = m.product_id
         where m.org_id = $1 and m.reason = 'sold' and ${inDays("$2", "$3", "$4")} group by p.id, p.name order by 2 desc, 1 limit $5`,
        [orgId, period.from_date, period.to_date, zone, BARS + 1])) as { label: string; value: number }[];
      return { show: "top_products", rows: rows.slice(0, BARS), more: rows.length > BARS };
    },
    async value_by_supplier() {
      const rows = await query(`with ${STOCK} select coalesce(supplier, 'No preferred supplier') as label, sum(value)::float8 as value from stock group by 1 order by 2 desc, 1 limit $2`, [orgId, BARS]);
      return { show: "value_by_supplier", rows: rows as { label: string; value: number }[] };
    },
    async open_orders() {
      const page = await listOrders(query, orgId, now, { status: "open" }, ROWS);
      return { show: "open_orders", matching_orders: page.matching_orders, rows: page.orders };
    },
    // What running out costs: things bought in the market because the usual supplier could not wait.
    async urgent_buying() {
      const from = `from public.stock_movements m join public.products p on p.org_id = m.org_id and p.id = m.product_id
        where m.org_id = $1 and m.reason = 'urgent_purchase' and ${inDays("$2", "$3", "$4")}`;
      const sums = async (d: Days) => (await query(
        `select count(*)::int as purchases, coalesce(sum(m.paid_total), 0)::float8 as paid, coalesce(sum(m.paid_total - m.normal_unit_cost * m.change), 0)::float8 as paid_more,
           (count(*) filter (where m.normal_unit_cost is null))::int as not_compared ${from}`, [orgId, d.from_date, d.to_date, zone]))[0];
      const now = await sums(period);
      const before = await sums(period.compared_with);
      const rows = await query(`select p.name as label, sum(m.paid_total)::float8 as value ${from} group by p.id, p.name order by 2 desc, 1 limit $5`, [orgId, period.from_date, period.to_date, zone, BARS]);
      return {
        show: "urgent_buying", purchases: Number(now.purchases), paid: Number(now.paid), paid_more: Number(now.paid_more), paid_more_before: Number(before.paid_more),
        not_compared: Number(now.not_compared), rows: rows as { label: string; value: number }[],
      };
    },
    async draft() {
      return { show: "draft", draft: await draftView(query, orgId, draft, currency) };
    },
  };
  const made: Block[] = [];
  for (const name of blocks) made.push(await make[name]()); // one connection: one after the other
  return { currency, today, period, blocks: made };
}
