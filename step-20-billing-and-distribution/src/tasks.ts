// MCP Tasks (the extension io.modelcontextprotocol/tasks): the standard way for an app to follow a long job.
//
//   generate_sales_report   answers at once with a task handle instead of the report
//   tasks/get               how far is it? Also carries the question to the user, and the finished report
//   tasks/update            the user's answer to that question
//   tasks/cancel            stop it
//
// The SDK has no server side for Tasks yet, so the three methods are written here. They keep nothing in
// memory: a task ID is the ID of a row in Neon and of its Workflow run, so any copy of the Worker can answer.
import { confirm, confirmationToken } from "./confirm";
import { MissingRequiredClientCapabilityError, ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { capabilitiesOf, supportsForms } from "./client";
import { ToolError } from "./db";
import { gateMethod } from "./gate";
import { isAdmin } from "./identity";
import { limited } from "./rate-limit";
import { unitsForReport } from "./plans";
import { askBeforeReport, lookAtReport, periodName, progressText, reportAnswer, startReport, type ReportJobs } from "./report-jobs";
import { ANSWER_EVENT, type AnswerPayload } from "./report-workflow";
import { cancelReport, type ReportRow } from "./reports";
import { recoverable } from "./results";
import { envelopeOf } from "./tenant";
import { clean, DATA_NOTE } from "./text";

export const TASKS = "io.modelcontextprotocol/tasks";
export const SIZE_QUESTION = "confirm_size"; // asked at most once in a task, so the key is never used twice
const MAX_YEARS = 5;

const supportsTasks = (ctx: ServerContext) => capabilitiesOf(ctx)?.extensions?.[TASKS] !== undefined;

// ---- From a report to a task -------------------------------------------------------------------

type TaskStatus = "working" | "input_required" | "completed" | "failed" | "cancelled";

function statusOf(row: ReportRow): { status: TaskStatus; statusMessage: string } {
  // The numbers are ready: the task is over, whatever happens to the approval later. A finished task must
  // never change its status again, so this comes before everything else.
  if (row.summary) return { status: "completed", statusMessage: `The ${periodName(row)} report is ready` };
  const why = row.ended_reason ?? "The report stopped.";
  switch (row.state) {
    case "confirming":
      return { status: "input_required", statusMessage: `Waiting for you to confirm a report of ${row.orders_total} orders` };
    case "failed":
      return { status: "failed", statusMessage: why };
    case "cancelled":
    case "refused": // the person who started it was removed
    case "expired":
      return { status: "cancelled", statusMessage: why };
    default: {
      const text = progressText(row);
      return { status: "working", statusMessage: text[0].toUpperCase() + text.slice(1) };
    }
  }
}

function taskOf(row: ReportRow) {
  return {
    taskId: row.id,
    ...statusOf(row),
    createdAt: row.created_at,
    lastUpdatedAt: row.updated_at,
    ttlMs: null, // reports stay in Neon, so the result can be fetched at any time
    pollIntervalMs: row.state === "confirming" ? 5000 : 2000,
  };
}

const sizeQuestion = (row: ReportRow) => ({
  method: "elicitation/create" as const,
  params: {
    mode: "form" as const,
    message:
      `This report covers more than a year: ${row.first_day} to ${row.last_day}, ${row.orders_total} orders. It uses ${unitsForReport(row)} units of your company's monthly plan limit. ` +
      "Tick the box to build it. If you do not, the report is cancelled and the units come back.",
    requestedSchema: {
      type: "object" as const,
      properties: { build: { type: "boolean" as const, title: "Yes, build this report" } },
    },
  },
});

const answerShape = z.object({
  action: z.enum(["accept", "decline", "cancel"]),
  content: z.object({ build: z.boolean().optional() }).nullish(),
});

const taskParams = z.object({ taskId: z.string().max(100) });
type TaskParams = z.infer<typeof taskParams>;

// ---- The extension ------------------------------------------------------------------------------

export function registerTasks(server: McpServer, jobs: ReportJobs): void {
  const { who, workflow } = jobs;
  const mcp = server.server;
  mcp.registerCapabilities({ extensions: { [TASKS]: {} } });

  // THE OWNERSHIP CHECK, for all three methods. A task of another company, a colleague's task and an ID that
  // does not exist get the same answer, so a guessed ID says nothing. Admins may follow and stop the
  // company's tasks. A published report can be read by everyone, but its task is still not theirs.
  const findTask = async (ctx: ServerContext, taskId: string): Promise<ReportRow> => {
    if (!supportsTasks(ctx)) throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { extensions: { [TASKS]: {} } } });
    const row = z.uuid().safeParse(taskId).success ? await lookAtReport(jobs, taskId) : null;
    if (!row || (row.created_by !== who.userId && !isAdmin(who.role))) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Task not found");
    }
    return row;
  };

  mcp.setRequestHandler("tasks/get", { params: taskParams }, gateMethod(who, "tasks/get", { scope: "sales:read", kind: "reads" }, async ({ taskId }: TaskParams, ctx) => {
    const row = await findTask(ctx, taskId);
    const task = taskOf(row);
    if (task.status === "input_required") return { ...task, inputRequests: { [SIZE_QUESTION]: sizeQuestion(row) } };
    if (task.status === "completed") {
      const { content, structuredContent } = clean(await reportAnswer(jobs, row));
      return { ...task, result: { content, structuredContent: { ...structuredContent, data_note: DATA_NOTE } } };
    }
    if (task.status === "failed") return { ...task, error: { code: ProtocolErrorCode.InternalError, message: task.statusMessage } };
    return task;
  }));

  mcp.setRequestHandler(
    "tasks/update",
    { params: taskParams },
    gateMethod(who, "tasks/update", { scope: "sales:write", kind: "writes" }, async ({ taskId }: TaskParams, ctx) => {
      const row = await findTask(ctx, taskId);
      // An admin may look at a colleague's task, but the question was asked to the person who started it.
      if (row.created_by !== who.userId) {
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Only the person who started this task can answer its question");
      }
      // The SDK takes inputResponses out of the params of every request and puts them here. An entry that is
      // not an object is dropped, and only its key is kept.
      const { inputResponses, droppedInputResponseKeys = [] } = ctx.mcpReq;
      if (!inputResponses) throw new ProtocolError(ProtocolErrorCode.InvalidParams, "inputResponses is missing");
      const answered = Object.hasOwn(inputResponses, SIZE_QUESTION) || droppedInputResponseKeys.includes(SIZE_QUESTION);
      // An answer to nothing, or a second answer, is ignored, as the extension asks.
      if (row.state !== "confirming" || !answered) return {};
      const answer = answerShape.safeParse(inputResponses[SIZE_QUESTION]);
      if (!answer.success) throw new ProtocolError(ProtocolErrorCode.InvalidParams, "The answer does not fit the form");
      const build = answer.data.action === "accept" && answer.data.content?.build === true;
      // The Workflow checks once more who answered, and that they are still a member, when it continues.
      const payload: AnswerPayload = { by: envelopeOf(who), build };
      await (await workflow.get(row.id)).sendEvent({ type: ANSWER_EVENT, payload });
      return {};
    }),
  );

  mcp.setRequestHandler("tasks/cancel", { params: taskParams }, gateMethod(who, "tasks/cancel", { scope: "sales:write", kind: "writes" }, async ({ taskId }: TaskParams, ctx) => {
    const row = await findTask(ctx, taskId);
    const reason = row.created_by === who.userId ? "Its owner cancelled it." : "An admin of the company cancelled it.";
    // First the row, then the run: from here on the run can save nothing, even if stopping it fails.
    // A task that is already over is left as it is.
    // Its owner never said yes to the cost, so the units come back. After that the work has been done.
    const unanswered = row.state === "confirming";
    if (await who.inCompany((query) => cancelReport(query, who.orgId, row.id, reason))) {
      if (unanswered) await who.usage.giveBackJob(row.id, "all");
      try {
        await (await workflow.get(row.id)).terminate();
      } catch {
        console.error(JSON.stringify({ org: who.orgId, event: "report_run_not_terminated", reportId: row.id, requestId: who.requestId }));
      }
    }
    return {};
  }));

  const day = z.iso.date().refine((d) => d >= "2000-01-01" && d <= "2100-12-31", "Use a date from 2000 to 2100");
  server.registerTool(
    "generate_sales_report",
    {
      title: "Generate sales report",
      description:
        "Build the full sales report of a period: totals by month, product and customer, saved for the company and published after an admin approves it. Use it when the user asks for a sales REPORT, for a year or for any other period of up to " +
        `${MAX_YEARS} years. For a quick number or a chart use get_sales_summary. ` +
        "It runs in the background as a task. The app follows it and delivers the report when it is ready, so do not start it again and do not say that it is ready before that. It costs 25 units of the company's monthly plan limit for each year. For a period of more than a year the app asks the user to confirm first. " +
        "In an app without tasks it only returns a report_id: then call get_report_status.",
      inputSchema: z
        .strictObject({
          from_date: day.describe("First day, as YYYY-MM-DD. For the year 2026: 2026-01-01"),
          to_date: day.describe("Last day, included, as YYYY-MM-DD. For the year 2026: 2026-12-31"),
          confirmation_token: confirmationToken,
        })
        .refine((v) => v.from_date <= v.to_date, "to_date is before from_date")
        .refine((v) => v.to_date < addYears(v.from_date, MAX_YEARS), `A report covers at most ${MAX_YEARS} years`),
      // Two things are left out on purpose. An outputSchema: a task handle has no structuredContent to check.
      // A screen: Claude does not run a tool with a screen as a task. The screen is on get_report_status.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(who, async (input, ctx): Promise<CallToolResult> => {
      const { from_date, to_date } = input;
      try {
        const tasks = supportsTasks(ctx);
        // The only way to see why an app got a plain answer instead of a task: what it said on this call.
        console.log(JSON.stringify({
          org: who.orgId, event: "report_asked", requestId: who.requestId, tasks, forms: supportsForms(ctx),
          newProtocol: ctx.mcpReq.envelope !== undefined, extensions: Object.keys(capabilitiesOf(ctx)?.extensions ?? {}),
        }));
        if (to_date >= addYears(from_date, 1) && !(tasks && supportsForms(ctx))) {
          throw new ToolError("A report of more than a year needs the user's confirmation, and this app cannot show that question. Nothing was started. Ask for at most one year at a time.");
        }
        const period = { first_day: from_date, last_day: to_date };
        // One question, not two: a report of more than a year asks in its task (sizeQuestion), with the units in it.
        const happens = to_date < addYears(from_date, 1) ? await askBeforeReport(jobs, period) : null;
        const stop = happens && (await confirm(who, ctx, { tool: "generate_sales_report", input, type: "build", happens }));
        if (stop) return stop as CallToolResult;
        const { row, isNew } = await startReport(jobs, period);
        // Never a task for an app that did not say, on THIS request, that it understands one.
        // The SDK has no type for this answer yet, but it sends it on unchanged.
        if (tasks) return { resultType: "task", ...taskOf(row) } as unknown as CallToolResult;
        const text = `Report ${row.id} for ${periodName(row)} ${isNew ? "started" : "was started before and is not finished or not approved yet"}. This app cannot follow it by itself: call get_report_status with this report_id in a few seconds.`;
        return { content: [{ type: "text", text }], structuredContent: { report_id: row.id, already_started: !isNew } };
      } catch (error) {
        return recoverable(error);
      }
    }),
  );
}

// "2024-02-29" plus one year is "2025-02-29", which no calendar has, but it still sorts correctly.
const addYears = (date: string, years: number) => `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;
