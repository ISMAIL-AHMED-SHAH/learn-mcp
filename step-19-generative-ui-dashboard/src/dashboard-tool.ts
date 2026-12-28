// show_dashboard: one screen for a whole question. The model sends the names of blocks and a period. It cannot send a
// number, a title, a company or any HTML, so the worst it can do is choose the wrong blocks.
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { MAX_BLOCKS, needsPeriod, readDashboard } from "./dashboard";
import { ToolError } from "./db";
import { isDaysOrder, namedDays, PERIOD_NAMES, resolvePeriod } from "./periods";
import type { ReportJobs } from "./report-jobs";
import { recoverable } from "./results";
import { dateInput } from "./sales-tools";
import { SCREENS } from "./screens";
import { readSettings } from "./settings";
import { BLOCKS, dashboardShape, type Block, type Dashboard } from "./shapes";
import { asData } from "./text";

const inputSchema = z
  .strictObject({
    blocks: z.array(z.enum(BLOCKS)).min(1).max(MAX_BLOCKS).refine((b) => new Set(b).size === b.length, "Name each block once")
      .describe("What to show, in this order, most important first"),
    period: z.enum(PERIOD_NAMES).optional().describe("The server works out the days, with the company's fiscal year"),
    from_date: dateInput.optional().describe("First day, for any other period, for example 2026-11-01. Give to_date too, and no period"),
    to_date: dateInput.optional().describe("Last day, for example 2026-11-30"),
  })
  .refine((i) => !i.period || (!i.from_date && !i.to_date), "Give a period or two dates, not both")
  .refine((i) => Boolean(i.from_date) === Boolean(i.to_date), "Give both from_date and to_date")
  .refine((i) => !i.from_date || !i.to_date || isDaysOrder({ from_date: i.from_date, to_date: i.to_date }), "from_date must not be after to_date");

const DESCRIPTION =
  "Show ONE screen that answers a broad question about the business, made of 1 to 4 blocks that you choose. Use it when the user asks how a period went ('how did we do last quarter?'), wants an overview, asks about the target, " +
  "or wants several things together ('show me my pending import and my draft order'). For one question about one thing use the single tool instead: get_sales_summary for one chart, list_orders to find orders, open_order_form to enter an order, get_report_status for a full report.\n" +
  "Blocks: kpis (revenue, orders, units and average order, against the period before and the target); trend (sales by month); ranking_by_product, ranking_by_customer, ranking_by_city, ranking_by_category (the top 5); " +
  "orders (the 10 latest); draft (the user's own draft order); import (the user's latest import); report (the latest yearly report).\n" +
  "Good choices: how did we do = kpis, trend, ranking_by_product. On track for the target = kpis. Overview = kpis, trend, ranking_by_product, ranking_by_customer. Where do sales come from = ranking_by_city, ranking_by_category. Pending work = import, draft.\n" +
  "draft, import and report need no period; every other block does. Call it once per question, and do not repeat the figures of the screen in a table. Afterwards say in one or two sentences what stands out.";

const change = (percent: number | null) => (percent === null ? "nothing to compare with" : `${percent > 0 ? "+" : ""}${percent}%`);

// The same facts in words, for the model and for apps without screens. Everything with a name goes inside asData.
function inWords(block: Block, currency: string): string[] {
  const rows = (list: { label: string; orders: number; units: number; revenue: number }[]) =>
    list.length ? list.map((r) => `- ${r.label}: ${r.revenue} ${currency}, ${r.orders} orders, ${r.units} units`) : ["(none)"];
  switch (block.show) {
    case "kpis": {
      const { revenue, orders, units, average_order, revenue_target, order_target, month_estimate } = block;
      return [
        `Revenue ${revenue.value} ${currency} (${change(revenue.change_percent)}, before ${revenue.before}). Orders ${orders.value} (${change(orders.change_percent)}, before ${orders.before}). Units ${units.value} (${change(units.change_percent)}, before ${units.before}). Average order ${average_order.value ?? "none"} (${change(average_order.change_percent)}).`,
        revenue_target ? `Revenue target for the whole period ${revenue_target.value} ${currency}: ${revenue_target.reached_percent}% reached.` : "No revenue target applies: none is set, or the period is not made of whole months.",
        ...(order_target ? [`Order target for the whole period ${order_target.value}: ${order_target.reached_percent}% reached.`] : []),
        ...(month_estimate === null ? [] : [`ESTIMATE for the whole month, if sales go on as they did so far: ${month_estimate} ${currency}. It is not a forecast.`]),
      ];
    }
    case "trend":
      return ["By month:", ...rows(block.months.map((m) => ({ ...m, label: `${m.label}${m.in_period ? "" : " (before the period)"}` })))];
    case "orders":
      return [`${block.matching_orders} orders, the latest ${block.rows.length}:`, ...block.rows.map((o) => `- #${o.order_id} ${o.order_date} ${o.customer}: ${o.total} ${currency}, ${o.products} product(s)`)];
    case "draft": {
      const d = block.draft;
      if (!d.has_draft) return ["Draft order: there is none."];
      return [
        `Draft order, NOT saved yet: ${d.customer ?? d.customer_email ?? "no customer"}, total ${d.total} ${currency}.`, ...d.items.map((i) => `- ${i.quantity} x ${i.product}`),
        d.problems.length ? `Before it can be submitted: ${d.problems.join(" ")}` : "Ready to submit.",
      ];
    }
    case "import": {
      const i = block.import;
      if (!i) return ["Import: this user has not imported anything."];
      return [`Latest import: ${i.state}. ${i.rows_done} of ${i.rows_total} rows imported, ${i.rows_failed} failed, ${i.rows_not_processed} not processed.${i.stopped_because ? ` ${i.stopped_because}` : ""}${i.rows_failed ? " get_import_status has the reasons." : ""}`];
    }
    case "report": {
      const r = block.report;
      if (!r) return ["Yearly report: there is none that this user may see."];
      const total = r.totals ? ` Revenue ${r.totals.revenue} ${currency} from ${r.totals.orders} orders.` : "";
      return [`Report for ${r.year ?? `${r.from_date} to ${r.to_date}`}: ${r.state}, ${r.current_step}.${total}${r.stopped_because ? ` ${r.stopped_because}` : ""}`];
    }
    default:
      return [`${block.show.replaceAll("_", " ")}${block.more ? `, the first ${block.rows.length}` : ""}:`, ...rows(block.rows)];
  }
}

function dashboardText({ currency, period, blocks }: Dashboard): string {
  const head = period
    ? `${period.name}: ${period.from_date} to ${period.to_date}, compared with ${period.compared_with.from_date} to ${period.compared_with.to_date}. Amounts in ${currency}.`
    : `How things are now. Amounts in ${currency}.`;
  return `${head}\n${asData(blocks.flatMap((b) => inWords(b, currency)).join("\n"))}`;
}

export function registerDashboard(server: McpServer, jobs: ReportJobs): void {
  registerAppTool(
    server,
    "show_dashboard",
    {
      title: "Sales dashboard",
      description: DESCRIPTION,
      inputSchema,
      outputSchema: dashboardShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: SCREENS.dashboard } },
    },
    async ({ blocks, period, from_date, to_date }) => {
      try {
        const today = new Date().toISOString().slice(0, 10);
        let days = from_date && to_date ? { from_date, to_date } : null;
        if (period) days = namedDays(period, today, (await readSettings(jobs.who, jobs.settingsCache)).settings.fiscal_year_start_month);
        if (!needsPeriod(blocks)) days = null;
        else if (!days) throw new ToolError(`These blocks need a period. Give one of ${PERIOD_NAMES.join(", ")}, or from_date and to_date.`);
        const dashboard = await readDashboard(jobs, blocks, days && resolvePeriod(days, today));
        return { content: [{ type: "text" as const, text: dashboardText(dashboard) }], structuredContent: dashboard };
      } catch (error) {
        return recoverable(error);
      }
    },
  );
}
