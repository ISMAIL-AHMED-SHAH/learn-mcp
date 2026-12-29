// What the report tools (src/report-tools.ts) and the MCP tasks (src/tasks.ts) share: start a report, look at
// it, and put it into words. Both are faces of the same thing: one row in Neon and one Workflow run, with one ID.
import { ToolError } from "./db";
import { isAdmin } from "./identity";
import { isCostly, unitsForReport } from "./plans";
import { APPROVAL_DAYS, type ReportParams } from "./report-workflow";
import { endReport, findReport, hasOrdersIn, hasUnfinishedReport, insertReport, yearOf, type Line, type Period, type ReportRow } from "./reports";
import { readSettings } from "./settings";
import type { ReportStatus } from "./shapes";
import { envelopeOf, type TenantContext } from "./tenant";
import { asData } from "./text";
import { inSpan } from "./trace";
import { costQuestion, takeJob } from "./usage";

export type ReportJobs = { who: TenantContext; workflow: Workflow<ReportParams>; settingsCache: KVNamespace };

const STOPPED = "The background job stopped before it finished. Nothing was published.";
const NEW_ROW_MINUTES = 10;

export const isUnfinished = (row: ReportRow) => row.state === "running" || row.state === "confirming" || row.state === "waiting";

// A run writes its own end into Neon. If Neon was away at that moment it could not, so an unfinished row is
// compared with the run itself. Without this, such a report would say "running" for ever.
async function hasStopped(workflow: Workflow<ReportParams>, row: ReportRow): Promise<boolean> {
  if (!isUnfinished(row)) return false;
  try {
    const { status } = await (await workflow.get(row.id)).status();
    return status === "errored" || status === "terminated" || status === "complete";
  } catch (error) {
    // No such run. A new row may be a moment older than its run, and other errors say nothing about the run.
    const missing = /not[_ .-]?found/i.test(String(error));
    return missing && Date.now() - Date.parse(row.created_at) > NEW_ROW_MINUTES * 60_000;
  }
}

// The report as this user should see it, or null. A run that died without a word is shown as failed.
export async function lookAtReport({ who, workflow }: ReportJobs, reportId?: string): Promise<ReportRow | null> {
  const viewer = { userId: who.userId, admin: isAdmin(who.role) };
  const row = await who.inCompany((query) => findReport(query, who.orgId, viewer, reportId));
  if (!row || !(await hasStopped(workflow, row))) return row;
  // It may have ended properly between the two reads, so read once more before saying that it died.
  const again = await who.inCompany((query) => findReport(query, who.orgId, viewer, row.id));
  if (!again || !isUnfinished(again)) return again;
  await who.usage.giveBackJob(row.id, "all"); // our failure, so the units come back: once, however often this is asked
  return { ...again, state: "failed", ended_reason: STOPPED };
}

// What to ask the person before a report that uses a big part of the month's units. null: nothing to ask, because it
// is small for this plan, or because this person's report is still unfinished and starting it again costs nothing.
export async function askBeforeReport({ who }: ReportJobs, period: Period): Promise<string | null> {
  const units = unitsForReport(period);
  if (!isCostly(units, who.plan)) return null;
  if (await who.inCompany((query) => hasUnfinishedReport(query, who.orgId, who.userId, period))) return null;
  return `Build the ${periodName(period)} sales report. ${await costQuestion(who, units)}`;
}

// First the row, then the run. The row says who owns the run, so a run without one does nothing. When this
// returns, the report can be looked up: a task handle must never point at something that is not there yet.
export async function startReport({ who, workflow }: ReportJobs, period: Period): Promise<{ row: ReportRow; isNew: boolean }> {
  const reportId = crypto.randomUUID();
  const run = { orgId: who.orgId, userId: who.userId, reportId };
  let taken = false;
  const insert = () =>
    who.inCompany(async (query) => {
      if (!(await hasOrdersIn(query, who.orgId, period))) {
        throw new ToolError(`Your company has no orders in ${periodName(period)}. Use get_sales_summary with group_by "month" to see which months have orders.`);
      }
      const inserted = await insertReport(query, who.orgId, { id: reportId, userId: who.userId, period });
      // Only a new report costs units. Without enough of them this throws, and the row is not saved either.
      if (inserted.isNew) await takeJob(who, reportId, unitsForReport(period));
      taken = inserted.isNew;
      return inserted;
    }).catch(async (error) => {
      if (taken) await who.usage.giveBackJob(reportId, "all"); // the last moment of the transaction failed
      throw error;
    });
  let started = await insert();
  if (!started.isNew && (await hasStopped(workflow, started.row))) {
    const dead = { ...run, reportId: started.row.id };
    await who.inCompany((query) => endReport(query, dead, "failed", STOPPED));
    await who.usage.giveBackJob(dead.reportId, "all");
    started = await insert();
  }
  if (!started.isNew) return started;
  try {
    await inSpan("workflow start report", {}, () => workflow.create({ id: reportId, params: { tenant: envelopeOf(who), report_id: reportId } }));
  } catch {
    console.error(JSON.stringify({ org: who.orgId, event: "report_not_started", requestId: who.requestId }));
    await who.inCompany((query) => endReport(query, run, "failed", "The background job could not be started."));
    await who.usage.giveBackJob(reportId, "all");
    throw new ToolError("The report could not be started. Nothing is running. Try again in a minute.");
  }
  return started;
}

// ---- In words --------------------------------------------------------------------------------

// The calendar year, when the report covers exactly one.
export function wholeYear(period: Period): number | null {
  const year = Number(period.first_day.slice(0, 4));
  const { first_day, last_day } = yearOf(year);
  return period.first_day === first_day && period.last_day === last_day ? year : null;
}
export const periodName = (period: Period) => String(wholeYear(period) ?? `${period.first_day} to ${period.last_day}`);

export function progressText(row: ReportRow): string {
  if (row.orders_total === null) return row.current_step;
  if (row.current_step !== "reading orders") return `${row.current_step} (all ${row.orders_total} orders read)`;
  return `reading orders, ${row.orders_read} of ${row.orders_total} done`;
}

function statusText(row: ReportRow, currency: string): string {
  const head = {
    running: `Still being built: ${progressText(row)}. Check again in about 10 seconds.`,
    confirming: "Not started yet: it covers more than a year, and the person who asked for it has to confirm that in the form their app shows.",
    waiting: `Ready, but NOT published: it waits for an admin's approval, for at most ${APPROVAL_DAYS} days. An admin approves it with approve_report.`,
    published: "Published. Everyone in the company can read it.",
    refused: `Refused, not published. ${row.ended_reason} Start a new report if it is still needed.`,
    expired: `Expired, not published. ${row.ended_reason} Start a new report if it is still needed.`,
    failed: `Failed. ${row.ended_reason} Start a new report if it is still needed.`,
    cancelled: `Cancelled. ${row.ended_reason} Start a new report if it is still needed.`,
  }[row.state];
  const s = row.summary;
  const list = (title: string, lines: Line[]) => [title, ...lines.map((l) => `- ${l.label}: ${l.revenue} (${l.orders} orders, ${l.units} units)`)];
  return [
    `Sales report ${periodName(row)}, ${row.id}, started ${row.created_at}: ${head}`,
    ...(s
      ? [
          `Total ${currency} ${s.totals.revenue} from ${s.totals.orders} orders, ${s.totals.units} units.`,
          asData([
            ...list("By month:", s.by_month),
            ...list(`Top products (${s.top_products.length} of ${s.products_total}):`, s.top_products),
            ...list(`Top customers (${s.top_customers.length} of ${s.customers_total}):`, s.top_customers),
          ].join("\n")),
        ]
      : []),
  ].join("\n");
}

// What get_report_status answers, and what a finished task holds as its result.
export async function reportAnswer({ who, settingsCache }: ReportJobs, row: ReportRow) {
  const { currency } = (await readSettings(who, settingsCache)).settings;
  const status: ReportStatus = {
    report_id: row.id,
    year: wholeYear(row),
    from_date: row.first_day,
    to_date: row.last_day,
    state: row.state,
    current_step: row.current_step,
    orders_read: row.orders_read,
    orders_total: row.orders_total,
    finished: !isUnfinished(row),
    started_at: row.created_at,
    published_at: row.published_at,
    stopped_because: row.ended_reason,
    currency,
    report: row.summary,
  };
  return { content: [{ type: "text" as const, text: statusText(row, currency) }], structuredContent: status };
}
