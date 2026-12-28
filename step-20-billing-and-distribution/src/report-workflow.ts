// The Workflow that builds a sales report. An MCP task (src/tasks.ts) is one run of it. Cloudflare runs it, not a request, so it can take
// minutes, wait days for an approval, and go on after a crash or a new deploy.
//
// How it survives: the result of every step.do is saved under the step's name. When the run continues,
// run() starts again from the top, but a step that already finished is not done again: its saved result
// comes back. So everything that touches the outside world is inside a step, and the names never change.
//
// A step can still run twice (it finished, but the answer was lost). Each one is safe to repeat:
//   check the run        counts the same orders and sets the same state
//   continue             sets the same state
//   read orders, page N  only reads, always the same range of order IDs
//   compute totals       only arithmetic
//   save the report      writes to this run's own row, and only while it is still "running"
//   publish              the same, and only while it is still "waiting"
//   end: ...             the same, and only while the run has not ended. Units go back once for each report
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep, type WorkflowStepConfig } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { z } from "zod";
import type { Query } from "./db";
import { isAdmin } from "./identity";
import { addUp, continueRun, endReport, openRun, publishReport, readPage, saveReport, type BadEnd, type Page, type RunKey } from "./reports";
import { companyOfEnvelope, companyUsageOf, parseEnvelope, recheckEnvelope, workOfEnvelope, type TenantEnvelope } from "./tenant";
import { inBackgroundSpan } from "./trace";

// The company and user are in the tenant envelope, filled in by the server from the verified token.
export type ReportParams = { tenant: TenantEnvelope; report_id: string };
export type ReportOutcome = { state: "published" | BadEnd | "unknown_report" };

export const APPROVAL_EVENT = "report-approval";
export type ApprovalPayload = { approver: TenantEnvelope };
export const APPROVAL_DAYS = 3;

// A report of more than a year asks its owner first. tasks/update sends the answer as this event.
export const ANSWER_EVENT = "report-answer";
export type AnswerPayload = { by: TenantEnvelope; build: boolean };
export const ANSWER_HOURS = 24;

// 5 tries after the first, waiting 5, 10, 20, 40 and 80 seconds: enough for a short database outage.
const RETRY: WorkflowStepConfig = { retries: { limit: 5, delay: "5 seconds", backoff: "exponential" }, timeout: "1 minute" };

// 50,000 orders. The free plan allows 1,024 steps in a run and 100 MB of saved results.
const MAX_PAGES = 100;

// A step's answer when the right to continue is gone. Returned, not thrown: a retry would change nothing.
type Refusal = { refused: string };
const isRefusal = (v: unknown): v is Refusal => typeof v === "object" && v !== null && "refused" in v;

const STARTER_GONE = "The person who started this report is no longer a member of the company.";

export class SalesReport extends WorkflowEntrypoint<Env, ReportParams> {
  async run(event: Readonly<WorkflowEvent<ReportParams>>, step: WorkflowStep): Promise<ReportOutcome> {
    const envelope = parseEnvelope(event.payload.tenant);
    const reportId = z.uuid().safeParse(event.payload.report_id);
    if (!envelope || !reportId.success) throw new NonRetryableError("The run's parameters are not valid");
    const run: RunKey = { orgId: envelope.orgId, userId: envelope.userId, reportId: reportId.data };

    const log = (outcome: string, more: Record<string, unknown> = {}) =>
      console.log(JSON.stringify({ org: run.orgId, event: "sales_report", reportId: run.reportId, requestId: envelope.requestId, outcome, ...more }));

    // step.do, with a span inside it, so a step whose saved result comes back makes no second span. The spans of
    // a run may lie days apart, in different traces: the request ID finds them all.
    const inStep = <T extends Rpc.Serializable<T>>(name: string, work: () => Promise<T>) =>
      step.do(name, RETRY, () => inBackgroundSpan(`workflow ${name}`, envelope, { "report.id": run.reportId }, work));

    // Every step that touches the company's data goes through here. The person's membership is read NOW:
    // they may have been removed since the run started. Each step opens its own connection, because a
    // connection cannot be saved between steps. The router picks the database, as it does for a request.
    const forStarter = async <T>(work: (query: Query) => Promise<T>): Promise<T | Refusal> => {
      const starter = await recheckEnvelope(this.env.AUTH_DB, envelope);
      if (!starter.ok) return { refused: STARTER_GONE };
      // The plan is read now too: a subscription can end while the report is built or waits for its approval.
      const { inCompany, planLost } = await workOfEnvelope(this.env, envelope);
      if (planLost) return { refused: planLost };
      return inCompany(work);
    };
    // Writing down how a run ended needs no right: it only stops the run.
    const end = async (state: BadEnd, reason: string): Promise<ReportOutcome> => {
      await inStep(`end: ${state}`, async () => {
        await (await companyOfEnvelope(this.env, envelope))((query) => endReport(query, run, state, reason));
        // Our failure, or a question that was not answered with yes: the units come back, once.
        if (state === "failed" || state === "cancelled") await companyUsageOf(this.env, run).giveBackJob(run.reportId, "all");
        log(state);
      });
      return { state };
    };

    // For the message, if a step runs out of tries. Set again in the same order when the run continues.
    let doing = "check the run";
    try {
      const opened = await inStep(doing, () => forStarter((query) => openRun(query, run)));
      if (isRefusal(opened)) return await end("refused", opened.refused);
      if (!opened) return { state: "unknown_report" }; // not this person's report: touch nothing

      if (opened.needs_answer) {
        // The run stops here and uses no CPU. The task shows as "input_required" meanwhile.
        doing = "wait for the answer";
        let answer: AnswerPayload | undefined;
        try {
          answer = (await step.waitForEvent<AnswerPayload>(doing, { type: ANSWER_EVENT, timeout: `${ANSWER_HOURS} hours` })).payload;
        } catch {
          return await end("cancelled", `Nobody answered the question about its size within ${ANSWER_HOURS} hours.`);
        }
        // Only the person who started the report may answer, and forStarter checks that they are STILL a member:
        // they may have been removed while the question was open, or between their answer and this step.
        const by = parseEnvelope(answer?.by);
        if (!by || by.orgId !== run.orgId || by.userId !== run.userId) {
          return await end("cancelled", "The answer did not come from the person who started this report.");
        }
        if (answer?.build !== true) return await end("cancelled", "The answer was not to build it.");
        doing = "continue";
        const go = await inStep(doing, () => forStarter((query) => continueRun(query, run)));
        if (isRefusal(go)) return await end("cancelled", go.refused);
        if (!go) return { state: "unknown_report" }; // cancelled meanwhile
      }

      const pages: Page[] = [];
      let after = 0;
      let read = 0;
      for (let n = 1; ; n++) {
        if (n > MAX_PAGES) return await end("failed", "This period has too many orders for one report. Ask for a shorter period.");
        doing = `read orders, page ${n}`;
        const page = await inStep(doing, () =>
          forStarter((query) => readPage(query, run, { ...opened, after, read_before: read })),
        );
        if (isRefusal(page)) return await end("refused", page.refused);
        pages.push(page);
        after = page.last_id;
        read += page.on_page;
        if (!page.full) break;
      }

      doing = "compute totals";
      const summary = await inStep(doing, async () => addUp(pages));

      doing = "save the report";
      const saved = await inStep(doing, () => forStarter((query) => saveReport(query, run, summary)));
      if (isRefusal(saved)) return await end("refused", saved.refused);
      if (!saved) return { state: "unknown_report" }; // the row was deleted, or cancelled meanwhile

      // The run stops here and uses no CPU. An approval sent a moment too early is kept until this point.
      doing = "wait for approval";
      let approval: unknown;
      try {
        approval = (await step.waitForEvent<ApprovalPayload>(doing, { type: APPROVAL_EVENT, timeout: `${APPROVAL_DAYS} days` })).payload;
      } catch {
        return await end("expired", `No admin approved this report within ${APPROVAL_DAYS} days.`);
      }

      // THE CONSEQUENTIAL STEP. Checking and publishing are ONE step on purpose. A check in a step of its
      // own would be saved, and a publish that is retried later would trust that old answer.
      doing = "publish";
      const published = await inStep(doing, async (): Promise<boolean | Refusal> => {
        const approver = parseEnvelope((approval as ApprovalPayload | undefined)?.approver);
        if (!approver || approver.orgId !== run.orgId) return { refused: "The approval did not come from this company." };
        const now = await recheckEnvelope(this.env.AUTH_DB, approver);
        if (!now.ok) return { refused: "The person who approved this report is no longer a member of the company." };
        if (!isAdmin(now.role)) return { refused: "The person who approved this report is no longer an admin of the company." };
        return forStarter((query) => publishReport(query, run, approver.userId));
      });
      if (isRefusal(published)) return await end("refused", published.refused);
      if (!published) return { state: "unknown_report" };
      log("published");
      return { state: "published" };
    } catch (error) {
      // A step ran out of tries. If this cannot be written down either, get_report_status still sees that
      // the run stopped. Throwing again makes the run show as "errored" in Cloudflare too.
      await end("failed", `The step "${doing}" failed, even after several tries. Nothing was published.`);
      throw error;
    }
  }
}
