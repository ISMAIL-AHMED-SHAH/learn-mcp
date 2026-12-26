// Reports as MCP tasks, spoken to the way an app does it: tools/call, then tasks/get, tasks/update and
// tasks/cancel on the 2026-07-28 protocol, with the Workflow running for real in the test runtime.
// isCreateTaskResultV2 and isDetailedTaskV2 are the extension's own check of the messages.
import { env } from "cloudflare:workers";
import { introspectWorkflow } from "cloudflare:test";
import { isCreateTaskResultV2, isDetailedTaskV2 } from "@modelcontextprotocol/ext-tasks/core/v2";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportParams } from "../src/report-workflow";
import { SIZE_QUESTION, TASKS } from "../src/tasks";
import { envelopeOf } from "../src/tenant";
import { call, callModern, callTool, type Claims, unmark } from "./helpers";
import { asCompany, ownerUrl } from "./helpers.db";
import { alice, bob, carol, connectorUrl, erin, freshData, settings, setupTenancyAuth, setupTenancyData, teardownTenancyData, zoeInA, type World } from "./tenancy/world";

const YEAR = { from_date: "2026-01-01", to_date: "2026-12-31" }; // all 250 orders of the demo company
const LONG = { from_date: "2025-07-01", to_date: "2026-12-31" }; // 18 months: the size must be confirmed
const APP = { extensions: { [TASKS]: {} }, elicitation: {} };
const YES = { action: "accept", content: { build: true } };

type Bindings = { SALES_REPORTS: Workflow<ReportParams> };
const bindings = env as unknown as Bindings;
const realWorkflow = bindings.SALES_REPORTS;
let world: World;

beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
beforeEach(() => freshData(world));
afterEach(() => {
  bindings.SALES_REPORTS = realWorkflow;
  settings.DEV_DATABASE_URL = connectorUrl;
});
afterAll(() => teardownTenancyData(world));

const generate = (who: Claims, period = YEAR, app: Record<string, unknown> = APP) =>
  callModern(who, "tools/call", { name: "generate_sales_report", arguments: period }, app).then((r) => r.body.result);
const begin = async (who: Claims, period = YEAR) => {
  const task = await generate(who, period);
  expect(task.resultType, JSON.stringify(task)).toBe("task");
  return task.taskId as string;
};
const ask = (who: Claims, method: string, params: Record<string, unknown>, app = APP) =>
  callModern(who, method, params, app).then((r) => r.body);
const get = async (who: Claims, taskId: string) => {
  const { result, error } = await ask(who, "tasks/get", { taskId });
  if (error) throw new Error(JSON.stringify(error));
  expect(result.resultType).toBe("complete");
  expect(isDetailedTaskV2(result), JSON.stringify(result)).toBe(true);
  return result;
};
const until = async (who: Claims, id: string, status: string) => {
  await vi.waitFor(async () => expect((await get(who, id)).status).toBe(status), { timeout: 30000, interval: 200 });
  return get(who, id);
};
const answer = (who: Claims, taskId: string, reply: unknown) =>
  ask(who, "tasks/update", { taskId, inputResponses: { [SIZE_QUESTION]: reply } });
const cancel = (who: Claims, taskId: string) => ask(who, "tasks/cancel", { taskId });
const runStatus = async (id: string) => (await (await realWorkflow.get(id)).status()).status;
const rowOf = async (org: string, id: string) =>
  (await asCompany((org === "test-e" ? world.dedicated : world.shared).query, org, "select * from public.reports where org_id = $1 and id = $2", [org, id]))[0];

const removeBob = () => env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind("u-bob", "test-a").run();
const addBob = () =>
  env.AUTH_DB.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)')
    .bind("m2", "test-a", "u-bob", "member", new Date().toISOString()).run();

// The tool "sends" the event here, and the test delivers it when it wants.
function holdEvents() {
  const held: { id: string; event: { type: string; payload: unknown } }[] = [];
  bindings.SALES_REPORTS = {
    create: (options: WorkflowInstanceCreateOptions<ReportParams>) => realWorkflow.create(options),
    get: async (id: string) => ({
      status: async () => (await realWorkflow.get(id)).status(),
      terminate: async () => (await realWorkflow.get(id)).terminate(),
      sendEvent: async (event: { type: string; payload: unknown }) => { held.push({ id, event }); },
    }),
  } as unknown as Workflow<ReportParams>;
  return {
    held,
    deliver: async () => { for (const { id, event } of held.splice(0)) await (await realWorkflow.get(id)).sendEvent(event); },
  };
}

describe("a report as a task", () => {
  it("the server says that it supports tasks", async () => {
    const { result } = await ask(alice, "server/discover", {});
    expect(result.capabilities.extensions).toHaveProperty([TASKS]);
  });

  it("answers at once with a handle, reports progress, and ends with the report", async () => {
    const created = await generate(bob);
    expect(isCreateTaskResultV2(created), JSON.stringify(created)).toBe(true);
    expect(created).toMatchObject({ resultType: "task", status: "working", ttlMs: null, pollIntervalMs: 2000 });
    expect(await runStatus(created.taskId)).toBeTruthy(); // the handle is the Workflow run
    const done = await until(bob, created.taskId, "completed");
    expect(done.result.structuredContent).toMatchObject({ report_id: created.taskId, year: 2026, orders_read: 250, orders_total: 250 });
    expect(done.result.structuredContent.report.totals.orders).toBe(250);
    // The same answer as the fallback tool gives.
    expect(unmark(done.result.content[0].text)).toBe(unmark((await callTool(bob, "get_report_status")).content[0].text));
  });

  it("counts the orders it has read, page by page", async () => {
    await asCompany(world.shared.query, "test-a", `insert into public.orders (org_id, id, customer_id, order_date)
      select 'test-a', 10000 + n, 1, date '2025-01-01' + (n % 365) from generate_series(1, 1203) n`);
    await asCompany(world.shared.query, "test-a", `insert into public.order_items (org_id, order_id, product_id, quantity, unit_price)
      select 'test-a', 10000 + n, 1, 1, 1 from generate_series(1, 1203) n`);
    await using all = await introspectWorkflow(realWorkflow);
    // The third page fails for ever, so the task stands still where it can be looked at.
    await all.modifyAll(async (m) => { await m.mockStepError({ name: "read orders, page 3" }, new Error("down")); });
    const id = await begin(alice, { from_date: "2025-01-01", to_date: "2025-12-31" });
    await vi.waitFor(async () => expect((await get(alice, id)).statusMessage).toBe("Reading orders, 1000 of 1203 done"), { timeout: 20000, interval: 200 });
    await cancel(alice, id);
  });

  it("stays completed when the report is published later", async () => {
    const id = await begin(alice);
    await until(alice, id, "completed");
    await callTool(alice, "approve_report", { report_id: id });
    await vi.waitFor(async () => expect((await rowOf("test-a", id)).state).toBe("published"), { timeout: 20000, interval: 200 });
    expect((await get(alice, id)).result.structuredContent.state).toBe("published");
  });

  it("stays completed when nobody approves it", async () => {
    await using all = await introspectWorkflow(realWorkflow);
    await all.modifyAll(async (m) => { await m.forceEventTimeout({ name: "wait for approval" }); });
    const id = await begin(alice);
    await vi.waitFor(async () => expect((await rowOf("test-a", id)).state).toBe("expired"), { timeout: 20000, interval: 200 });
    expect((await get(alice, id)).status).toBe("completed");
  });

  it("a run that breaks is a failed task, with a reason and no inner details", async () => {
    await using all = await introspectWorkflow(realWorkflow);
    await all.modifyAll(async (m) => {
      await m.disableRetryDelays();
      await m.mockStepError({ name: "compute totals" }, new Error("secret detail"));
    });
    const id = await begin(alice);
    const failed = await until(alice, id, "failed");
    expect(failed.error).toMatchObject({ code: -32603, message: expect.stringContaining('"compute totals"') });
    expect(JSON.stringify(failed)).not.toContain("secret detail");
    const [instance] = await all.get();
    await instance.waitForStatus("errored");
  });

  it("the same call again gives the same task", async () => {
    const both = await Promise.all([begin(alice), begin(alice)]);
    expect(both[0]).toBe(both[1]);
  });

  it("refuses a period that is wrong, empty or too long, without a task", async () => {
    for (const period of [
      { from_date: "2026-05-01", to_date: "2026-04-30" },
      { from_date: "2011-01-01", to_date: "2011-12-31" },
      { from_date: "2021-12-31", to_date: "2026-12-31" },
    ]) {
      const r = await generate(alice, period);
      expect(r, JSON.stringify(period)).toMatchObject({ isError: true });
      expect(r.taskId).toBeUndefined();
    }
  });
});

describe("the question about a big report", () => {
  it("up to exactly one year there is no question", async () => {
    const id = await begin(alice, { from_date: "2026-01-02", to_date: "2027-01-01" });
    await until(alice, id, "completed");
  });

  it("more than a year: the task asks, waits, and goes on after a yes", async () => {
    const id = await begin(bob, LONG);
    const asked = await until(bob, id, "input_required");
    expect(asked.inputRequests).toEqual({
      [SIZE_QUESTION]: {
        method: "elicitation/create",
        params: expect.objectContaining({ mode: "form", message: expect.stringContaining("2025-07-01 to 2026-12-31, 250 orders") }),
      },
    });
    expect((await rowOf("test-a", id)).orders_read).toBe(0); // nothing was read before the answer
    expect((await answer(bob, id, YES)).result).toEqual(expect.objectContaining({ resultType: "complete" }));
    expect((await until(bob, id, "completed")).result.structuredContent).toMatchObject({ year: null, from_date: "2025-07-01" });
  });

  it.each([
    ["declines", { action: "decline" }],
    ["closes the form", { action: "cancel" }],
    ["sends it without the tick", { action: "accept", content: { build: false } }],
  ])("the user %s: the task is cancelled and nothing was read", async (_name, reply) => {
    const id = await begin(bob, LONG);
    await until(bob, id, "input_required");
    await answer(bob, id, reply);
    expect((await until(bob, id, "cancelled")).statusMessage).toContain("not to build it");
    expect(await rowOf("test-a", id)).toMatchObject({ orders_read: 0, summary: null });
  });

  it("nobody answers: cancelled after a day", async () => {
    await using all = await introspectWorkflow(realWorkflow);
    await all.modifyAll(async (m) => { await m.forceEventTimeout({ name: "wait for the answer" }); });
    const id = await begin(bob, LONG);
    expect((await until(bob, id, "cancelled")).statusMessage).toContain("24 hours");
  });

  it("an answer with another key is ignored, and one that does not fit is refused", async () => {
    const { held } = holdEvents();
    const id = await begin(bob, LONG);
    await until(bob, id, "input_required");
    expect((await ask(bob, "tasks/update", { taskId: id, inputResponses: { other: YES } })).result).toBeTruthy();
    for (const wrong of [{ action: "yes" }, "yes", { method: "elicitation/create", result: YES }]) {
      expect((await answer(bob, id, wrong)).error?.code, JSON.stringify(wrong)).toBe(-32602);
    }
    expect((await ask(bob, "tasks/update", { taskId: id })).error.code).toBe(-32602); // no answers at all
    expect(held).toEqual([]);
    expect((await get(bob, id)).status).toBe("input_required");
  });

  it("only the person who started it may answer: not an admin, not a colleague", async () => {
    const { held } = holdEvents();
    const id = await begin(bob, LONG);
    await until(bob, id, "input_required");
    expect((await answer(alice, id, YES)).error).toMatchObject({ code: -32602, message: expect.stringContaining("Only the person") });
    expect((await answer(zoeInA, id, YES)).error).toMatchObject({ code: -32602, message: "Task not found" });
    expect(held).toEqual([]);
  });

  it.each([["test-a", "u-alice"], ["test-b", "u-bob"]])("the Workflow checks who answered by itself too (%s, %s)", async (orgId, userId) => {
    const id = await begin(bob, LONG);
    await until(bob, id, "input_required");
    const by = envelopeOf({ orgId, userId, requestId: "r" });
    await (await realWorkflow.get(id)).sendEvent({ type: "report-answer", payload: { by, build: true } });
    expect((await until(bob, id, "cancelled")).statusMessage).toContain("did not come from the person");
  });

  // THE CHECKLIST'S TEST: removed while the task waits. The answer was sent while they were still a member.
  it("the user is removed while the task waits: cancelled, not continued", async () => {
    const { held, deliver } = holdEvents();
    const id = await begin(bob, LONG);
    await until(bob, id, "input_required");
    await answer(bob, id, YES);
    expect(held).toHaveLength(1);
    await removeBob();
    try {
      expect((await callModern(bob, "tasks/get", { taskId: id }, APP)).status).toBe(403);
      await deliver();
      // The admin can see why it ended.
      expect((await until(alice, id, "cancelled")).statusMessage).toContain("no longer a member");
      // It never got past the question: the next step would have refused too, but only after "working".
      expect(await rowOf("test-a", id)).toMatchObject({
        state: "cancelled", current_step: "waiting for the answer about its size", orders_read: 0, summary: null,
      });
    } finally {
      await addBob();
    }
    expect((await get(bob, id)).status).toBe("cancelled"); // coming back changes nothing
  });
});

describe("cancelling", () => {
  it("terminates the Workflow run, and the task stays cancelled", async () => {
    const id = await begin(bob, LONG);
    await until(bob, id, "input_required");
    expect((await cancel(bob, id)).result).toEqual(expect.objectContaining({ resultType: "complete" }));
    expect(await runStatus(id)).toBe("terminated");
    expect(await get(bob, id)).toMatchObject({ status: "cancelled", statusMessage: "Its owner cancelled it." });
    expect((await answer(bob, id, YES)).result).toBeTruthy(); // too late, ignored
    expect((await cancel(bob, id)).result).toBeTruthy(); // again: nothing to do
    expect((await get(bob, id)).status).toBe("cancelled");
    expect(await begin(bob, LONG)).not.toBe(id); // and it does not block a new one
  });

  it("a run that cannot be stopped still saves nothing", async () => {
    bindings.SALES_REPORTS = {
      create: (o: WorkflowInstanceCreateOptions<ReportParams>) => realWorkflow.create(o),
      get: async (id: string) => {
        const run = await realWorkflow.get(id);
        return { status: () => run.status(), sendEvent: (e: never) => run.sendEvent(e), terminate: async () => { throw new Error("down"); } };
      },
    } as unknown as Workflow<ReportParams>;
    const id = await begin(bob, LONG);
    await until(bob, id, "input_required");
    expect((await cancel(bob, id)).result).toBeTruthy();
    const run = await realWorkflow.get(id);
    await run.sendEvent({ type: "report-answer", payload: { by: envelopeOf({ orgId: "test-a", userId: "u-bob", requestId: "r" }), build: true } });
    await vi.waitFor(async () => expect((await run.status()).status).toBe("complete"), { timeout: 20000, interval: 200 });
    expect(await rowOf("test-a", id)).toMatchObject({ state: "cancelled", summary: null, orders_read: 0 });
  });

  it("a finished report is left alone, and can still be approved", async () => {
    const id = await begin(bob);
    await until(bob, id, "completed");
    expect((await cancel(bob, id)).result).toBeTruthy();
    expect((await get(bob, id)).status).toBe("completed");
    expect((await callTool(alice, "approve_report", { report_id: id })).structuredContent!.approval_sent).toBe(true);
  });

  it("an admin may stop a colleague's task, a plain colleague may not", async () => {
    const id = await begin(bob, LONG);
    await until(bob, id, "input_required");
    expect((await cancel(zoeInA, id)).error.message).toBe("Task not found");
    expect((await get(bob, id)).status).toBe("input_required");
    await cancel(alice, id);
    expect((await get(bob, id)).statusMessage).toBe("An admin of the company cancelled it.");
  });
});

describe("tenant isolation", () => {
  // Also with a role that skips row-level security, so that only the queries keep companies apart.
  it.each([["both guards", false], ["the queries alone", true]])("another company's task does not exist, for every method (%s)", async (_name, bypass) => {
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    const { held } = holdEvents();
    const id = await begin(alice, LONG);
    await until(alice, id, "input_required");
    const before = await rowOf("test-a", id);
    const inputResponses = { [SIZE_QUESTION]: YES };
    for (const method of ["tasks/get", "tasks/update", "tasks/cancel"]) {
      const theirs = await ask(carol, method, { taskId: id, inputResponses });
      const nobodys = await ask(carol, method, { taskId: crypto.randomUUID(), inputResponses });
      const nonsense = await ask(carol, method, { taskId: "1 or 1=1", inputResponses });
      expect(theirs.error, method).toEqual({ code: -32602, message: "Task not found" });
      expect(nobodys.error, method).toEqual(theirs.error);
      expect(nonsense.error, method).toEqual(theirs.error);
    }
    expect(held).toEqual([]);
    expect(await rowOf("test-a", id)).toEqual(before);
    expect(await runStatus(id)).not.toBe("terminated");
  });

  it("a published report can be read by a colleague, but its task is not theirs", async () => {
    const id = await begin(bob);
    await until(bob, id, "completed");
    await callTool(alice, "approve_report", { report_id: id });
    await vi.waitFor(async () => expect((await callTool(zoeInA, "get_report_status", { report_id: id })).isError).toBeFalsy(), { timeout: 20000, interval: 200 });
    expect((await ask(zoeInA, "tasks/get", { taskId: id })).error.message).toBe("Task not found");
  });

  it("an enterprise company's task lives in its own database", async () => {
    const id = await begin(erin);
    expect((await until(erin, id, "completed")).result.structuredContent.report.totals.orders).toBe(250);
    expect(await rowOf("test-e", id)).toBeTruthy();
    expect(await asCompany(world.shared.query, "test-e", "select 1 from public.reports where org_id = 'test-e'")).toEqual([]);
  });

  it("the tool takes no company", async () => {
    const r = await generate(alice, { ...YEAR, org_id: "test-b" } as typeof YEAR);
    expect(r).toMatchObject({ isError: true });
  });
});

describe("an app without tasks", () => {
  it("gets a normal answer and follows the report with get_report_status", async () => {
    for (const send of [
      () => generate(bob, YEAR, {}), // a new app that does not know tasks
      () => call(bob, "tools/call", { name: "generate_sales_report", arguments: YEAR }).then((r) => r.body.result), // an older protocol
    ]) {
      const r = await send();
      expect(r.taskId).toBeUndefined();
      expect(r.resultType ?? "complete").toBe("complete");
      const { report_id } = r.structuredContent;
      await vi.waitFor(async () => expect((await callTool(bob, "get_report_status", { report_id })).structuredContent!.state).toBe("waiting"), { timeout: 20000, interval: 200 });
    }
  });

  it("cannot start a report of more than a year, because nobody could confirm it", async () => {
    for (const app of [{}, { extensions: { [TASKS]: {} } }, { ...APP, elicitation: { url: {} } }]) {
      expect(await generate(bob, LONG, app), JSON.stringify(app)).toMatchObject({ isError: true });
    }
    expect((await callTool(bob, "get_report_status")).content[0].text).toContain("no report yet");
    expect((await generate(bob, LONG, { ...APP, elicitation: { form: {} } })).resultType).toBe("task");
  });

  it("the task methods say which capability is missing", async () => {
    for (const method of ["tasks/get", "tasks/update", "tasks/cancel"]) {
      const { error } = await ask(bob, method, { taskId: crypto.randomUUID(), inputResponses: {} }, {} as typeof APP);
      expect(error, method).toMatchObject({ code: -32021, data: { requiredCapabilities: { extensions: { [TASKS]: {} } } } });
    }
  });

  it("generate_sales_report names no screen: Claude would not run it as a task", async () => {
    const { result } = await ask(bob, "tools/list", {});
    const tool = result.tools.find((t: { name: string }) => t.name === "generate_sales_report");
    expect(tool._meta?.ui).toBeUndefined();
    expect(tool.outputSchema).toBeUndefined();
  });
});
