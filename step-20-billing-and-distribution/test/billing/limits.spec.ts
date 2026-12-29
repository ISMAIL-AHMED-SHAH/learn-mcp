// The monthly limit: what costs units, that the last ones cannot be spent twice, and that a cancelled plan stops work
// that is already waiting. Most tests use the Free plan, because 100 units are quickly gone.
import { env } from "cloudflare:workers";
import { createMessageBatch, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyUsage } from "../../src/company-usage";
import { resetsOn } from "../../src/company-usage";
import { namesOf } from "../../src/environments";
import type { ImportMessage } from "../../src/import-messages";
import worker from "../../src/index";
import { unitsForImport, unitsForReport } from "../../src/plans";
import { SIZE_QUESTION, TASKS } from "../../src/tasks";
import { companyUsageOf, PLAN_LOST } from "../../src/tenant";
import { callModern, callOnce, callTool, tokenIn, type Claims } from "../helpers";
import { asCompany, setPlan } from "../helpers.db";
import { A, alice, B, bob, carol, connectorUrl, erin, E, freshData, settings, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "../tenancy/world";

const { importQueue, importDlq } = namesOf("development");
const bindings = env as unknown as { ORDER_IMPORTS: Queue; SALES_REPORTS: Workflow };
const real = { queue: bindings.ORDER_IMPORTS, workflow: bindings.SALES_REPORTS };
let world: World;
let sent: ImportMessage[] = [];

beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
beforeEach(async () => {
  await freshData(world);
  sent = [];
  bindings.ORDER_IMPORTS = {
    sendBatch: async (messages: Iterable<{ body: ImportMessage }>) => { for (const m of messages) sent.push(structuredClone(m.body)); },
  } as unknown as Queue;
});
afterEach(() => {
  Object.assign(bindings, { ORDER_IMPORTS: real.queue, SALES_REPORTS: real.workflow });
  settings.DEV_DATABASE_URL = connectorUrl;
});
afterAll(() => teardownTenancyData(world));

const usage = (org: string) => companyUsageOf(env as never, { orgId: org });
const used = async (org: string) => (await usage(org).look()).used;
const spend = (org: string, units: number) => usage(org).take(units, 1_000_000);
const plan = (org: string, name: "free" | "pro" | "team") => setPlan(world.shared.query, org, name);
const csv = (rows: number, day = 1) =>
  ["customer_email,order_date,product,quantity,unit_price", ...Array.from({ length: rows }, (_, i) => `ayesha.khan@example.com,2025-01-0${day},Stapler,${i + 1},10`)].join("\n");
const importRows = (who: Claims, rows: number, day = 1) => callTool(who, "bulk_import_orders", { csv: csv(rows, day) });
const deliver = async (bodies: unknown[], queue = importQueue) =>
  worker.queue(createMessageBatch(queue, bodies.map((body, i) => ({ id: `m${i}`, timestamp: new Date(), attempts: 1, body }))), env);
const read = (who: Claims) => callOnce(who, "list_orders", { limit: 1 });
const count = async (org: string, table: string) =>
  Number((await asCompany(world.shared.query, org, `select count(*)::int as n from public.${table} where org_id = $1`, [org]))[0].n);

describe("one call, one unit", () => {
  it("a tool costs 1, get_my_plan costs nothing", async () => {
    await read(alice);
    await callOnce(alice, "get_my_plan");
    expect(await used(A)).toBe(1);
  });

  it("20 calls at the same moment with 5 units left: exactly 5 work", async () => {
    await plan(A, "free");
    await spend(A, 95);
    const all = await Promise.all(Array.from({ length: 20 }, () => read(alice)));
    expect(all.filter((r) => !r.isError)).toHaveLength(5);
    expect(await used(A)).toBe(100);
  });

  it("says what happened, when it ends and where to go, and get_my_plan still works", async () => {
    await plan(A, "free");
    await spend(A, 100);
    const r = await read(bob);
    expect(r.content[0].text).toMatch(/^Monthly limit reached\. This needs 1 unit, and your company has 0 left.*Free plan.*Nothing was done.*starts again on \d{4}-\d\d-01 \(UTC\).*\/billing/);
    expect((await callOnce(bob, "get_my_plan")).structuredContent).toMatchObject({ units_used: 100, units_left: 0, manage_url: null });
    expect((await callOnce(alice, "get_my_plan")).structuredContent!.manage_url).toMatch(/\/billing$/);
  });

  it("the people of a company share one limit, and another company's is not touched", async () => {
    await plan(A, "free");
    await spend(A, 99);
    expect((await read(bob)).isError).toBeFalsy();
    expect((await read(alice)).isError).toBe(true);
    expect((await read(carol)).isError).toBeFalsy();
    expect(await used(B)).toBe(1);
  });

  it("a company with a database of its own has its limit too", async () => {
    await plan(E, "free");
    await spend(E, 100);
    expect((await read(erin)).content[0].text).toMatch(/^Monthly limit reached/);
  });

  it("a confirmed action is one call, but a made-up token does not make a call free", async () => {
    const args = { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 1 }] };
    const asked = await callOnce(alice, "create_order", args);
    expect((await callOnce(alice, "create_order", { ...args, confirmation_token: tokenIn(asked)! })).isError).toBeFalsy();
    expect(await used(A)).toBe(1);
    await callOnce(alice, "create_order", { ...args, confirmation_token: "made-up" });
    expect(await used(A)).toBe(2);
    // A real token of another tool is no second half either.
    const other = tokenIn(await callOnce(alice, "create_order", args))!;
    expect(await used(A)).toBe(3);
    await callOnce(alice, "bulk_import_orders", { csv: csv(1), confirmation_token: other });
    expect(await used(A)).toBe(4);
  });

  it("a call that the rate limit stopped costs nothing", async () => {
    const before = 20;
    for (let i = 0; i < before; i++) await callOnce(alice, "clear_draft");
    expect((await callOnce(alice, "clear_draft")).content[0].text).toMatch(/^Rate limit/);
    expect(await used(A)).toBe(before);
  });

  it("a bigger plan works on the next call, and the used units stay", async () => {
    await plan(A, "free");
    await spend(A, 100);
    expect((await read(alice)).isError).toBe(true);
    await plan(A, "pro");
    expect((await read(alice)).isError).toBeFalsy();
    expect(await used(A)).toBe(101);
  });

  it("a new month starts at zero, and nothing of the old one comes back", async () => {
    await usage(A).take(80, 100, { job: "old" });
    await runInDurableObject(usage(A), (_o: CompanyUsage, state) => state.storage.kv.put("count", { month: "2020-01", used: 80 }));
    expect(await used(A)).toBe(0);
    await spend(A, 3);
    expect(await usage(A).giveBackJob("old", "all")).toBe(0);
    expect(await used(A)).toBe(3);
    expect(resetsOn("2026-12")).toBe("2027-01-01");
  });
});

it("a part of a job gives its units back once, and a job never more than it took", async () => {
  await usage(A).take(20, 100, { job: "job" });
  expect(await usage(A).giveBackJob("job", "part 1", 5)).toBe(5);
  expect(await usage(A).giveBackJob("job", "part 1", 5)).toBe(0);
  expect(await usage(A).giveBackJob("job", "part 2", 50)).toBe(15);
  expect(await usage(A).giveBackJob("job", "all")).toBe(0);
  expect(await usage(A).giveBackJob("another job", "all")).toBe(0);
  expect(await used(A)).toBe(0);
});

describe("what a big job costs", () => {
  it.each([[1, 1], [10, 1], [11, 2], [500, 50], [1000, 100]])("%i rows are %i units", (rows, units) => expect(unitsForImport(rows)).toBe(units));
  it.each([
    ["2026-01-01", "2026-12-31", 25], ["2026-01-01", "2027-01-01", 50], ["2026-03-01", "2026-03-01", 25], ["2024-02-29", "2025-02-28", 25],
    ["2024-02-29", "2025-03-01", 50], ["2021-01-01", "2025-12-31", 125],
  ])("a report from %s to %s", (first_day, last_day, units) => expect(unitsForReport({ first_day, last_day })).toBe(units));
});

describe("an import", () => {
  it("costs 1 for every 10 rows, says it in the question, and the same file again costs only the call", async () => {
    expect((await callOnce(alice, "bulk_import_orders", { csv: csv(95) })).content[0].text).toMatch(/uses 10 of your company's 15000 units/);
    expect(await used(A)).toBe(1); // asked, and nobody said yes yet
    expect((await importRows(alice, 95)).isError).toBeFalsy();
    expect(await used(A)).toBe(11);
    await importRows(alice, 95);
    expect(await used(A)).toBe(12);
  });

  it("without enough units saves nothing, queues nothing and takes nothing", async () => {
    await plan(A, "free");
    await spend(A, 60);
    const r = await importRows(alice, 500);
    expect(r.content[0].text).toMatch(/^Monthly limit reached\. This needs 50 units, and your company has 39 left/);
    expect(await count(A, "imports")).toBe(0);
    expect(sent).toEqual([]);
  });

  it("two imports at the same moment, with units for one: one is saved", async () => {
    await plan(A, "free");
    await spend(A, 30);
    const both = await Promise.all([importRows(alice, 500, 1), importRows(alice, 500, 2)]);
    expect(both.filter((r) => !r.isError)).toHaveLength(1);
    expect(await count(A, "imports")).toBe(1);
    expect(await used(A)).toBeLessThanOrEqual(100);
  });

  it("gives units back when the server fails, and only once for each message", async () => {
    await importRows(alice, 95);
    const before = await used(A);
    await deliver([sent[0]], importDlq); // 50 rows that ran out of tries
    await deliver([sent[0]], importDlq);
    expect(await used(A)).toBe(before - 5);
  });

  it("gives them back when the queue does not answer", async () => {
    bindings.ORDER_IMPORTS = { sendBatch: async () => { throw new Error("away"); } } as unknown as Queue;
    await importRows(alice, 100);
    expect(await used(A)).toBe(0); // all of it, also the unit of the call
  });

  it("stops in the queue when the plan ended, and the units do not come back", async () => {
    await importRows(alice, 95);
    await deliver([sent[0]]);
    const orders = await count(A, "orders");
    const before = await used(A);
    await plan(A, "free");
    await deliver([sent[1]]);
    expect(await count(A, "orders")).toBe(orders);
    const status = (await callOnce(alice, "get_import_status")).structuredContent!;
    expect(status).toMatchObject({ finished: true, stopped_because: PLAN_LOST, rows_done: 50 });
    expect(await used(A)).toBe(before + 1);
  });

  it("goes on when the plan became bigger meanwhile", async () => {
    await plan(A, "pro");
    await importRows(alice, 20);
    await plan(A, "team");
    await deliver(sent);
    expect((await callOnce(alice, "get_import_status")).structuredContent).toMatchObject({ rows_done: 20 });
  });
});

describe("a report", () => {
  const YEAR = { from_date: "2026-01-01", to_date: "2026-12-31" };
  const LONG = { from_date: "2025-07-01", to_date: "2026-12-31" };
  const APP = { extensions: { [TASKS]: {} }, elicitation: {} };
  const until = (state: string) =>
    vi.waitFor(async () => expect((await callOnce(alice, "get_report_status")).structuredContent!.state).toBe(state), { timeout: 30000, interval: 300 });
  const generate = (args: object) => callModern(alice, "tools/call", { name: "generate_sales_report", arguments: args }, APP).then((r) => r.body.result);

  it("asks first on the Free plan, with the price, and not on the Team plan", async () => {
    expect((await callOnce(bob, "start_sales_report", { year: 2026 })).content[0].text).not.toMatch(/CONFIRMATION/);
    expect(await used(A)).toBe(25);
    await plan(B, "free");
    const asked = await callOnce(carol, "start_sales_report", { year: 2026 });
    expect(asked.content[0].text).toMatch(/CONFIRMATION NEEDED[^]*uses 25 of the 100 units/);
    expect((await callOnce(carol, "start_sales_report", { year: 2026, confirmation_token: tokenIn(asked)! })).isError).toBeFalsy();
    expect(await used(B)).toBe(25);
    // The same report again: it is not built twice, so there is nothing to ask and only the call costs.
    expect((await callOnce(carol, "start_sales_report", { year: 2026 })).isError).toBeFalsy();
    expect(await used(B)).toBe(26);
  });

  it("without enough units starts nothing", async () => {
    await plan(A, "free");
    await spend(A, 80);
    expect((await callTool(alice, "start_sales_report", { year: 2026 })).content[0].text).toMatch(/This needs 25 units, and your company has 19 left/);
    expect(await count(A, "reports")).toBe(0);
  });

  it("asks nobody for a yes that would be refused, and the refused call costs nothing", async () => {
    await plan(A, "free");
    await spend(A, 80);
    for (const [name, args] of [["start_sales_report", { year: 2026 }], ["bulk_import_orders", { csv: csv(300) }]] as const) {
      expect((await callOnce(alice, name, args)).content[0].text, name).toMatch(/^Monthly limit reached/);
    }
    expect(await used(A)).toBe(80);
    // Exactly enough is enough.
    await usage(A).giveBack(5);
    expect((await callTool(alice, "start_sales_report", { year: 2026 })).isError).toBeFalsy();
    expect(await used(A)).toBe(100);
  });

  it("gives the units back when it could not be started", async () => {
    bindings.SALES_REPORTS = { create: async () => { throw new Error("away"); }, get: async () => { throw new Error("away"); } } as unknown as Workflow;
    expect((await callTool(alice, "start_sales_report", { year: 2026 })).isError).toBe(true);
    expect(await used(A)).toBe(0);
  });

  it("of more than a year asks once, with its price, and a no gives the units back", async () => {
    const task = await generate(LONG);
    expect(task.resultType, JSON.stringify(task)).toBe("task");
    expect(await used(A)).toBe(50);
    let seen: any;
    await vi.waitFor(async () => {
      seen = (await callModern(alice, "tasks/get", { taskId: task.taskId }, APP)).body.result;
      expect(seen.status).toBe("input_required");
    }, { timeout: 30000, interval: 300 });
    expect(JSON.stringify(seen.inputRequests)).toMatch(/It uses 50 units/);
    await callModern(alice, "tasks/update", { taskId: task.taskId, inputResponses: { [SIZE_QUESTION]: { action: "decline" } } }, APP);
    await vi.waitFor(async () => expect(await used(A)).toBe(0), { timeout: 30000, interval: 300 });
  });

  it("waits for its approval, the plan ends, and it is not published", async () => {
    await generate(YEAR);
    await until("waiting");
    await plan(A, "free");
    const { report_id } = (await callOnce(alice, "get_report_status")).structuredContent!;
    await callTool(alice, "approve_report", { report_id });
    await until("refused");
    expect((await callOnce(alice, "get_report_status")).structuredContent!.stopped_because).toBe(PLAN_LOST);
  });
});

it("a plan in a message is never believed: the one in the database counts", async () => {
  await importRows(alice, 20);
  await plan(A, "free");
  await deliver([{ ...sent[0], tenant: { ...sent[0].tenant, plan: "team" } }]);
  expect((await callOnce(alice, "get_import_status")).structuredContent).toMatchObject({ stopped_because: PLAN_LOST });
});
