// The data of the dashboard. The model chose the blocks (src/dashboard-tool.ts); every number is worked out here, for the
// signed-in company and user only. A block gets what its part of the screen draws and nothing more: totals, not all orders.
import type { Query } from "./db";
import { draftView } from "./draft-tools";
import { importStatus } from "./imports";
import { monthLabels, monthsBefore, type Days, type ResolvedPeriod } from "./periods";
import { playbookOf } from "./playbook";
import { lookAtReport, wholeYear, isUnfinished, type ReportJobs } from "./report-jobs";
import { listOrders, salesSummary, salesTotals, type SummaryGroup } from "./sales";
import { readSettings } from "./settings";
import type { Block, BlockName, Dashboard, RankingName } from "./shapes";

const TOP = 5;
const ORDERS = 10;
const TREND_MONTHS = 6; // at least: one month alone shows no trend
const MAX_TREND_MONTHS = 24;

export const MAX_BLOCKS = 4;
// These show how things are now, so a period means nothing to them.
const NO_PERIOD: readonly BlockName[] = ["draft", "import", "report"];
export const needsPeriod = (blocks: readonly BlockName[]) => blocks.some((b) => !NO_PERIOD.includes(b));

const GROUP: Record<RankingName, SummaryGroup> = {
  ranking_by_product: "product", ranking_by_customer: "customer", ranking_by_city: "city", ranking_by_category: "category",
};
const cents = (n: number) => Math.round(n * 100) / 100;
const oneDecimal = (n: number) => Math.round(n * 10) / 10;

function measure(value: number | null, before: number | null) {
  // From nothing to something is not a percentage.
  return { value, before, change_percent: value !== null && before ? oneDecimal(((value - before) / before) * 100) : null };
}
const targetOf = (monthly: number | null, months: number | null, value: number) => {
  if (!monthly || months === null) return null;
  const whole = cents(monthly * months);
  return { value: whole, reached_percent: oneDecimal((value / whole) * 100) };
};

async function kpis(query: Query, orgId: string, period: ResolvedPeriod): Promise<Block> {
  const now = await salesTotals(query, orgId, period);
  const before = await salesTotals(query, orgId, period.compared_with);
  const playbook = await playbookOf(query, orgId);
  const average = (t: typeof now) => (t.orders ? cents(t.revenue / t.orders) : null);
  return {
    show: "kpis",
    revenue: measure(now.revenue, before.revenue),
    orders: measure(now.orders, before.orders),
    units: measure(now.units, before.units),
    average_order: measure(average(now), average(before)),
    revenue_target: targetOf(playbook.monthly_revenue_target, period.months, now.revenue),
    order_target: targetOf(playbook.monthly_order_target, period.months, now.orders),
    month_estimate: period.in_progress && period.months === 1 ? cents((now.revenue / period.days) * period.days_in_full) : null,
  };
}

async function trend(query: Query, orgId: string, period: Days): Promise<Block> {
  const asked = monthLabels(period.from_date, period.to_date).length;
  const shown = Math.min(Math.max(asked, TREND_MONTHS), MAX_TREND_MONTHS);
  // The months before the period are whole. A period that starts in the middle of a month keeps its first day,
  // when it is longer than the months that are shown anyway.
  const start = monthsBefore(period.to_date, shown - 1);
  const from_date = asked >= TREND_MONTHS && period.from_date > start ? period.from_date : start;
  const { rows } = await salesSummary(query, orgId, "month", { from_date, to_date: period.to_date }, MAX_TREND_MONTHS);
  const sold = new Map(rows.map((r) => [r.label, r]));
  // A month without sales must be seen as zero, not be missing.
  const months = monthLabels(from_date, period.to_date).map((label) => ({
    ...(sold.get(label) ?? { label, orders: 0, units: 0, revenue: 0 }), in_period: label >= period.from_date.slice(0, 7),
  }));
  return { show: "trend", months };
}

export async function readDashboard(jobs: ReportJobs, names: readonly BlockName[], period: ResolvedPeriod | null): Promise<Dashboard> {
  const { who, settingsCache } = jobs;
  const { currency } = (await readSettings(who, settingsCache)).settings;
  // Nobody can ask for another person's draft: the object's name comes from the verified user.
  const draft = names.includes("draft") ? await who.state.getDraft() : null;
  // Follows the same rule as get_report_status: your own, published ones, and all of them for an admin.
  const row = names.includes("report") ? await lookAtReport(jobs) : null;

  const block = async (query: Query, show: BlockName): Promise<Block> => {
    switch (show) {
      case "draft":
        return { show, draft: await draftView(query, who.orgId, draft, currency) };
      case "import":
        return { show, import: await importStatus(query, who.orgId, who.userId) };
      case "report":
        return {
          show,
          report: row && {
            report_id: row.id, year: wholeYear(row), from_date: row.first_day, to_date: row.last_day, state: row.state,
            current_step: row.current_step, orders_read: row.orders_read, orders_total: row.orders_total, finished: !isUnfinished(row),
            started_at: row.created_at, published_at: row.published_at, stopped_because: row.ended_reason, totals: row.summary?.totals ?? null,
          },
        };
    }
    if (!period) throw new Error(`The block ${show} needs a period`); // the tool checked this before
    switch (show) {
      case "kpis":
        return kpis(query, who.orgId, period);
      case "trend":
        return trend(query, who.orgId, period);
      case "orders": {
        const page = await listOrders(query, who.orgId, { from_date: period.from_date, to_date: period.to_date }, ORDERS);
        return {
          show, matching_orders: page.matching_orders,
          rows: page.orders.map((o) => ({ order_id: o.order_id, order_date: o.order_date, customer: o.customer, products: o.items.length, total: o.total })),
        };
      }
      default: {
        const { rows, truncated } = await salesSummary(query, who.orgId, GROUP[show], period, TOP);
        return { show, rows, more: truncated };
      }
    }
  };

  // One transaction for all blocks, one query after another: they share one connection.
  const blocks = await who.inCompany(async (query) => {
    const read: Block[] = [];
    for (const name of names) read.push(await block(query, name));
    return read;
  });
  if (!period) return { currency, period: null, blocks };
  const { name, from_date, to_date, in_progress, compared_with, earlier, later } = period;
  return { currency, period: { name, from_date, to_date, in_progress, compared_with, earlier, later }, blocks };
}
