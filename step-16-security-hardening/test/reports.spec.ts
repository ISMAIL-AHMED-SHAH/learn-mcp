// Reports end to end: the tools, the Workflow running for real in the test runtime, and the approval.
// To change somebody's rights between the approval and the publish step, a test holds the event back.
import { env } from "cloudflare:workers";
import { introspectWorkflow } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportParams } from "../src/report-workflow";
import { addUp, endReport, insertReport, openRun, publishReport, readPage, saveReport, yearOf, type RunKey } from "../src/reports";
import { envelopeOf } from "../src/tenant";
import { callTool, type Claims } from "./helpers";
import { asCompany, ownerUrl } from "./helpers.db";
import { alice, bob, carol, connectorUrl, erin, freshData, settings, setupTenancyAuth, setupTenancyData, teardownTenancyData, zoeInA, type World } from "./tenancy/world";

const YEAR = 2026; // every order of the demo company is in this year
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

const start = async (who: Claims, year = YEAR) => {
  const r = await callTool(who, "start_sales_report", { year });
  expect(r.isError, r.content[0].text).toBeFalsy();
  return r.structuredContent!.report_id as string;
};
const status = async (who: Claims, report_id?: string) =>
  (await callTool(who, "get_report_status", report_id ? { report_id } : {})).structuredContent!;
const until = async (who: Claims, id: string, state: string, timeout = 30000) => {
  await vi.waitFor(async () => expect((await status(who, id)).state).toBe(state), { timeout, interval: 200 });
  return status(who, id);
};
const approve = (who: Claims, report_id: string) => callTool(who, "approve_report", { report_id });
const dbOf = (org: string) => (org === "test-e" ? world.dedicated : world.shared);
const rowOf = async (org: string, id: string) =>
  (await asCompany(dbOf(org).query, org, "select * from public.reports where org_id = $1 and id = $2", [org, id]))[0];

const setRole = (user: string, org: string, role: string) =>
  env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "userId" = ?2 AND "organizationId" = ?3').bind(role, user, org).run();
const removeFrom = (user: string, org: string) =>
  env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind(user, org).run();
const addMember = (id: string, user: string, org: string, role: string) =>
  env.AUTH_DB.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)')
    .bind(id, org, user, role, new Date().toISOString()).run();

// approve_report "sends" the event here, and the test delivers it when it wants.
function holdEvents() {
  const held: { id: string; event: { type: string; payload: unknown } }[] = [];
  bindings.SALES_REPORTS = {
    create: (options: WorkflowInstanceCreateOptions<ReportParams>) => realWorkflow.create(options),
    get: async (id: string) => ({
      status: async () => (await realWorkflow.get(id)).status(),
      sendEvent: async (event: { type: string; payload: unknown }) => { held.push({ id, event }); },
    }),
  } as unknown as Workflow<ReportParams>;
  return {
    held,
    deliver: async () => { for (const { id, event } of held.splice(0)) await (await realWorkflow.get(id)).sendEvent(event); },
  };
}

describe("a report", () => {
  it("starts at once, is built, waits, and is published after the approval", async () => {
    const id = await start(bob); // a plain member may start one
    const waiting = await until(bob, id, "waiting");
    expect(waiting).toMatchObject({ year: YEAR, finished: false, published_at: null, stopped_because: null });
    // The same numbers as the tool that adds up the whole year in one query.
    for (const [group_by, list] of [["month", "by_month"], ["product", "top_products"], ["customer", "top_customers"]]) {
      const s = (await callTool(bob, "get_sales_summary", { group_by, limit: 24, from_date: `${YEAR}-01-01`, to_date: `${YEAR}-12-31` })).structuredContent!;
      expect(waiting.report.totals).toEqual(s.totals);
      const byLabel = (rows: { label: string }[]) => [...rows].sort((a, b) => a.label.localeCompare(b.label));
      if (list === "by_month") expect(byLabel(waiting.report[list])).toEqual(byLabel(s.rows));
      else expect(waiting.report[list].map((l: { revenue: number }) => l.revenue)).toEqual(s.rows.slice(0, 10).map((l: { revenue: number }) => l.revenue));
    }
    expect(waiting.report.customers_total).toBe(12);

    const sent = await approve(alice, id);
    expect(sent.structuredContent).toEqual({ report_id: id, approval_sent: true, state: "waiting" });
    expect(await until(bob, id, "published")).toMatchObject({ finished: true, published_at: expect.stringMatching(/Z$/) });
    expect(await rowOf("test-a", id)).toMatchObject({ created_by: "u-bob", approved_by: "u-alice" });
    // Approving again changes nothing.
    expect((await approve(alice, id)).structuredContent).toMatchObject({ approval_sent: false, state: "published" });
  });

  it("reads more than one page, and the pages add up", async () => {
    await asCompany(world.shared.query, "test-a", `insert into public.orders (org_id, id, customer_id, order_date)
      select 'test-a', 10000 + n, 1, date '2025-01-01' + (n % 365) from generate_series(1, 1203) n`);
    await asCompany(world.shared.query, "test-a", `insert into public.order_items (org_id, order_id, product_id, quantity, unit_price)
      select 'test-a', 10000 + n, 1 + n % 3, 2, 0.35 from generate_series(1, 1203) n`);
    await using all = await introspectWorkflow(realWorkflow);
    const id = await start(alice, 2025);
    const s = await until(alice, id, "waiting");
    expect(s.report.totals).toEqual({ orders: 1203, units: 2406, revenue: 842.1 });
    expect(s.report.by_month).toHaveLength(12);
    expect(s.report.top_products.map((p: { orders: number }) => p.orders)).toEqual([401, 401, 401]);
    const [instance] = await all.get();
    expect(await instance.waitForStepResult({ name: "read orders, page 3" })).toMatchObject({ orders: 203, full: false });
  });

  it("a year without orders is refused at once, and leaves nothing behind", async () => {
    const r = await callTool(alice, "start_sales_report", { year: 2011 });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("no orders in 2011");
    expect((await callTool(alice, "get_report_status")).content[0].text).toContain("no report yet");
  });

  it("a repeated start gives the same report; two at the same moment too", async () => {
    const both = await Promise.all([1, 2].map(() => callTool(alice, "start_sales_report", { year: YEAR })));
    expect(both.map((r) => r.structuredContent!.already_started).sort()).toEqual([false, true]);
    expect(new Set(both.map((r) => r.structuredContent!.report_id)).size).toBe(1);
    const id = both[0].structuredContent!.report_id;
    await until(alice, id, "waiting");
    expect(await start(alice)).toBe(id);
    await approve(alice, id);
    await until(alice, id, "published");
    expect(await start(alice)).not.toBe(id); // finished, so a new one may start
  });
});

describe("when something breaks", () => {
  it("the database fails in a real step: the step is tried again and the run goes on", { timeout: 60000 }, async () => {
    await world.shared.query("revoke select on public.order_items from stockroom_app");
    let id: string;
    try {
      id = await start(alice);
      await new Promise((r) => setTimeout(r, 2000));
      expect((await status(alice, id)).state).toBe("running");
    } finally {
      await world.shared.query("grant select on public.order_items to stockroom_app");
    }
    expect((await until(alice, id!, "waiting", 40000)).report.totals.orders).toBe(250);
  });

  it("a step that fails twice is tried again", async () => {
    await using all = await introspectWorkflow(realWorkflow);
    await all.modifyAll(async (m) => {
      await m.disableRetryDelays();
      await m.mockStepError({ name: "save the report" }, new Error("down"), 2);
    });
    expect((await until(alice, await start(alice), "waiting")).report.totals.orders).toBe(250);
  });

  it("a step that always fails: the report says which one, and a new one can start", async () => {
    let id: string;
    {
      await using all = await introspectWorkflow(realWorkflow);
      await all.modifyAll(async (m) => {
        await m.disableRetryDelays();
        await m.mockStepError({ name: "compute totals" }, new Error("secret detail"));
      });
      id = await start(alice);
      const s = await until(alice, id, "failed");
      expect(s).toMatchObject({ finished: true, report: null, stopped_because: expect.stringContaining('"compute totals"') });
      expect(JSON.stringify(s)).not.toContain("secret detail");
      expect((await approve(alice, id)).isError).toBe(true);
      const [instance] = await all.get();
      await instance.waitForStatus("errored");
    }
    expect(await start(alice)).not.toBe(id);
  });

  it("a run that died without writing it down is shown as failed, and does not block a new one", async () => {
    const id = await start(alice);
    await until(alice, id, "waiting");
    await (await realWorkflow.get(id)).terminate();
    expect(await status(alice, id)).toMatchObject({ state: "failed", finished: true, stopped_because: expect.stringContaining("stopped") });
    expect((await approve(alice, id)).isError).toBe(true);
    expect(await start(alice)).not.toBe(id);
    expect(await rowOf("test-a", id)).toMatchObject({ state: "failed" });
  });

  it("a run that never existed: shown as failed, but not in its first minutes", async () => {
    const id = crypto.randomUUID();
    await asCompany(world.shared.query, "test-a", `insert into public.reports (org_id, id, created_by, first_day, last_day) values ('test-a', '${id}', 'u-alice', '${YEAR}-01-01', '${YEAR}-12-31')`);
    expect((await status(alice, id)).state).toBe("running");
    await asCompany(world.shared.query, "test-a", "update public.reports set created_at = now() - interval '1 hour' where org_id = 'test-a'");
    expect((await status(alice, id)).state).toBe("failed");
  });

  it("the run cannot be created: the report is failed, not left waiting", async () => {
    bindings.SALES_REPORTS = { ...realWorkflow, create: async () => { throw new Error("down"); } } as unknown as Workflow<ReportParams>;
    const r = await callTool(alice, "start_sales_report", { year: YEAR });
    expect(r.isError).toBe(true);
    expect(await status(alice)).toMatchObject({ state: "failed" });
  });

  it("nobody approves: the report expires", async () => {
    await using all = await introspectWorkflow(realWorkflow);
    await all.modifyAll(async (m) => { await m.forceEventTimeout({ name: "wait for approval" }); });
    const id = await start(alice);
    expect(await until(alice, id, "expired")).toMatchObject({ published_at: null, stopped_because: expect.stringContaining("3 days") });
  });

  it("every step may run twice", async () => {
    const run: RunKey = { orgId: "test-a", userId: "u-alice", reportId: crypto.randomUUID() };
    const query = <T>(fn: (q: World["app"]["query"]) => Promise<T>) => inCompany(run.orgId, fn);
    const twice = async <T>(fn: (q: World["app"]["query"]) => Promise<T>) => {
      const first = await query(fn);
      expect(await query(fn)).toEqual(first);
      return first;
    };
    await query((q) => insertReport(q, run.orgId, { id: run.reportId, userId: run.userId, period: yearOf(YEAR) }));
    const opened = await twice((q) => openRun(q, run));
    const page = await twice((q) => readPage(q, run, { ...opened!, after: 0, read_before: 0 }));
    expect(addUp([page])).toEqual(addUp([page]));
    expect(await twice((q) => saveReport(q, run, addUp([page])))).toBe(true);
    expect(await twice((q) => publishReport(q, run, "u-alice"))).toBe(true);
    const before = await rowOf(run.orgId, run.reportId);
    await query((q) => publishReport(q, run, "u-someone-else"));
    await query((q) => endReport(q, run, "failed", "too late"));
    expect(await rowOf(run.orgId, run.reportId)).toEqual(before);
  });
});

// One transaction as the connector role, like forTenant.
async function inCompany<T>(org: string, fn: (q: World["app"]["query"]) => Promise<T>): Promise<T> {
  const { query } = world.app;
  await query("begin");
  try {
    await query("select set_config('app.tenant_id', $1, true)", [org]);
    const result = await fn(query);
    await query("commit");
    return result;
  } catch (error) {
    await query("rollback");
    throw error;
  }
}

describe("authority when the work runs", () => {
  it("a plain member cannot approve, not even their own report", async () => {
    const id = await start(bob);
    await until(bob, id, "waiting");
    expect((await approve(bob, id)).content[0].text).toMatch(/^403/);
    expect((await status(bob, id)).state).toBe("waiting");
  });

  it("a report that is still being built cannot be approved", async () => {
    const id = crypto.randomUUID();
    await asCompany(world.shared.query, "test-a", `insert into public.reports (org_id, id, created_by, first_day, last_day) values ('test-a', '${id}', 'u-alice', '${YEAR}-01-01', '${YEAR}-12-31')`);
    expect((await approve(alice, id)).content[0].text).toContain("still being built");
  });

  // THE CHECKLIST'S TEST: the approver loses the right between the approval and the publish step.
  it.each([
    ["demoted", () => setRole("u-alice", "test-a", "member"), () => setRole("u-alice", "test-a", "admin"), "no longer an admin"],
    ["removed", () => removeFrom("u-alice", "test-a"), () => addMember("m1", "u-alice", "test-a", "admin"), "no longer a member"],
  ])("the approver is %s after approving: not published", async (_name, lose, restore, reason) => {
    const { held, deliver } = holdEvents();
    const id = await start(bob);
    await until(bob, id, "waiting");
    expect((await approve(alice, id)).structuredContent!.approval_sent).toBe(true);
    expect(held).toHaveLength(1);
    await lose();
    try {
      await deliver();
      expect(await until(bob, id, "refused")).toMatchObject({ finished: true, published_at: null, stopped_because: expect.stringContaining(reason) });
    } finally {
      await restore();
    }
    // The right came back, but the refused run stays refused.
    expect((await approve(alice, id)).isError).toBe(true);
    expect(await rowOf("test-a", id)).toMatchObject({ state: "refused", approved_by: null });
  });

  it("the starter was removed while the report waited: not published", async () => {
    const id = await start(bob);
    await until(bob, id, "waiting");
    await removeFrom("u-bob", "test-a");
    try {
      await approve(alice, id);
      expect(await until(alice, id, "refused")).toMatchObject({ stopped_because: expect.stringContaining("started this report is no longer a member") });
    } finally {
      await addMember("m2", "u-bob", "test-a", "member");
    }
  });

  it("the starter was removed before the run began: nothing is read", async () => {
    const id = crypto.randomUUID();
    await asCompany(world.shared.query, "test-a", `insert into public.reports (org_id, id, created_by, first_day, last_day) values ('test-a', '${id}', 'u-gone', '${YEAR}-01-01', '${YEAR}-12-31')`);
    await realWorkflow.create({ id, params: { tenant: { orgId: "test-a", userId: "u-gone", requestId: "r" }, report_id: id } });
    expect(await until(alice, id, "refused")).toMatchObject({ report: null });
  });
});

describe("tenant isolation", () => {
  // Also with a role that skips row-level security, so that only the queries keep companies apart.
  it.each([["both guards", false], ["the queries alone", true]])("another company cannot see or approve a run (%s)", async (_name, bypass) => {
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    const id = await start(alice);
    await until(alice, id, "waiting");
    const { held } = holdEvents();
    for (const tool of ["get_report_status", "approve_report"]) {
      const theirs = await callTool(carol, tool, { report_id: id });
      const nobodys = await callTool(carol, tool, { report_id: crypto.randomUUID() });
      expect(theirs.isError, tool).toBe(true);
      expect(theirs.content[0].text).toBe(nobodys.content[0].text);
    }
    expect((await callTool(carol, "get_report_status")).content[0].text).toContain("no report yet");
    expect(held).toEqual([]);
    // After publishing, everyone in company A may read it, and still nobody in company B.
    bindings.SALES_REPORTS = realWorkflow;
    await approve(alice, id);
    await until(zoeInA, id, "published");
    expect((await callTool(carol, "get_report_status", { report_id: id })).isError).toBe(true);
  });

  it("a colleague sees a report only once it is published; an admin sees it before", async () => {
    const id = await start(bob);
    await until(bob, id, "waiting");
    expect((await callTool(zoeInA, "get_report_status", { report_id: id })).isError).toBe(true);
    expect((await status(alice)).report_id).toBe(id);
  });

  it.each([["both guards", false], ["the queries alone", true]])("the numbers hold only the company's own orders (%s)", async (_name, bypass) => {
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    const mine = (await until(carol, await start(carol), "waiting")).report;
    // Compared with another tool first: a report that always added in company A would "not change" either.
    const year = { from_date: `${YEAR}-01-01`, to_date: `${YEAR}-12-31` };
    expect(mine.totals).toEqual((await callTool(carol, "get_sales_summary", { group_by: "month", ...year })).structuredContent!.totals);
    await freshData(world);
    const run = (sql: string) => asCompany(world.shared.query, "test-a", sql);
    await run("update public.products set name = name || ' ONLY-A' where org_id = 'test-a'");
    await run("update public.customers set name = name || ' ONLY-A' where org_id = 'test-a'");
    await run("update public.order_items set quantity = quantity * 7 where org_id = 'test-a'");
    await run(`insert into public.orders (org_id, id, customer_id, order_date) select 'test-a', 90000 + n, 1, date '${YEAR}-03-01' from generate_series(1, 9) n`);
    expect((await until(carol, await start(carol), "waiting")).report).toEqual(mine);
  });

  it.each([["both guards", false], ["the queries alone", true]])("a run that names the wrong company or person changes nothing (%s)", async (_name, bypass) => {
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    const id = crypto.randomUUID(); // alice's row; the forged runs carry its ID with other names on it
    await asCompany(world.shared.query, "test-a", `insert into public.reports (org_id, id, created_by, first_day, last_day) values ('test-a', '${id}', 'u-alice', '${YEAR}-01-01', '${YEAR}-12-31')`);
    for (const tenant of [{ orgId: "test-b", userId: "u-carol" }, { orgId: "test-a", userId: "u-bob" }]) {
      const forged = await realWorkflow.create({ id: crypto.randomUUID(), params: { tenant: { ...tenant, requestId: "r" }, report_id: id } });
      await vi.waitFor(async () => expect((await forged.status()).status).toBe("complete"), { timeout: 20000, interval: 200 });
      expect((await forged.status()).output).toEqual({ state: "unknown_report" });
    }
    expect(await rowOf("test-a", id)).toMatchObject({ state: "running", current_step: "waiting to start", summary: null });
  });

  it("an approval that names another company is refused, also from an admin there", async () => {
    const id = await start(alice);
    await until(alice, id, "waiting");
    const approver = envelopeOf({ orgId: "test-b", userId: "u-carol", requestId: "r" });
    await (await realWorkflow.get(id)).sendEvent({ type: "report-approval", payload: { approver } });
    expect(await until(alice, id, "refused")).toMatchObject({ stopped_because: expect.stringContaining("did not come from this company") });
  });

  it("an enterprise company's report is built from, and saved in, its own database", async () => {
    const id = await start(erin);
    await until(erin, id, "waiting");
    await approve(erin, id);
    expect((await until(erin, id, "published")).report.totals.orders).toBe(250);
    expect(await rowOf("test-e", id)).toBeTruthy();
    expect(await asCompany(world.shared.query, "test-e", "select 1 from public.reports where org_id = 'test-e'")).toEqual([]);
  });

  it("the tools take no company, and the envelope comes from the token", async () => {
    let params: ReportParams | undefined;
    bindings.SALES_REPORTS = { create: async (o: { params: ReportParams }) => { params = o.params; } } as unknown as Workflow<ReportParams>;
    const smuggled = await callTool(alice, "start_sales_report", { year: YEAR, org_id: "test-b" }).catch(() => ({ isError: true }));
    expect(smuggled.isError).toBe(true);
    expect(params).toBeUndefined();
    await start(alice);
    expect(params!.tenant).toMatchObject({ orgId: "test-a", userId: "u-alice" });
  });
});
