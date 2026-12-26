// Imports end to end: the tool, the queue's messages and the consumer. Most tests catch the messages
// and deliver them by hand, so they can deliver twice, late, or after somebody was removed.
import { env } from "cloudflare:workers";
import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { ImportMessage } from "../src/import-messages";
import { namesOf } from "../src/environments";
import { retryDelay } from "../src/import-consumer";
import { alice, bob, carol, erin, setupTenancyAuth, setupTenancyData, teardownTenancyData, freshData, settings, connectorUrl, type World } from "./tenancy/world";
import { callTool } from "./helpers";
import { asCompany, ownerUrl } from "./helpers.db";

const { importDlq: IMPORT_DLQ, importQueue: IMPORT_QUEUE } = namesOf("development");

const HEAD = "customer_email,order_date,product,quantity,unit_price";
const good = (n: number, day = 1) =>
  Array.from({ length: n }, (_, i) => `ayesha.khan@example.com,2025-01-${String(day).padStart(2, "0")},Stapler,${(i % 1000) + 1},10`);
const csv = (lines: string[]) => [HEAD, ...lines].join("\n");

type Bindings = { ORDER_IMPORTS: Queue };
const bindings = env as unknown as Bindings;
const realQueue = bindings.ORDER_IMPORTS;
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
    sendBatch: async (messages: Iterable<{ body: ImportMessage }>) => {
      for (const m of messages) sent.push(structuredClone(m.body));
    },
  } as unknown as Queue;
});
afterEach(() => {
  bindings.ORDER_IMPORTS = realQueue;
  settings.DEV_DATABASE_URL = connectorUrl;
});
afterAll(() => teardownTenancyData(world));

async function deliver(bodies: unknown[], queue = IMPORT_QUEUE, attempts = 1) {
  const batch = createMessageBatch(queue, bodies.map((body, i) => ({ id: `m${i}`, timestamp: new Date(), attempts, body })));
  const ctx = createExecutionContext();
  await worker.queue(batch, env);
  const result = await getQueueResult(batch, ctx);
  return { acked: result.explicitAcks, retried: result.retryMessages.map((m) => m.msgId) };
}
const start = async (who: typeof alice, lines: string[]) => {
  const r = await callTool(who, "bulk_import_orders", { csv: csv(lines) });
  expect(r.isError, r.content[0].text).toBeFalsy();
  return r.structuredContent!.import_id as string;
};
const status = async (who: typeof alice, import_id?: string) =>
  (await callTool(who, "get_import_status", import_id ? { import_id } : {})).structuredContent!;
const dbOf = (org: string) => (org === "test-e" ? world.dedicated : world.shared);
const count = async (org: string, table = "orders") =>
  Number((await asCompany(dbOf(org).query, org, `select count(*)::int as n from public.${table} where org_id = $1`, [org]))[0].n);
const setRole = (user: string, org: string, role: string) =>
  env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "userId" = ?2 AND "organizationId" = ?3').bind(role, user, org).run();
const removeFrom = (user: string, org: string) =>
  env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind(user, org).run();
const addAdmin = (id: string, user: string, org: string) =>
  env.AUTH_DB.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,\'admin\',?4)')
    .bind(id, org, user, new Date().toISOString()).run();

describe("an import", () => {
  it("answers at once, then saves the good rows and reports the bad ones", async () => {
    const id = await start(alice, [
      "AYESHA.KHAN@example.com,2025-01-05,desk lamp,2,1500.50",
      "nobody@example.com,2025-01-05,Stapler,1,",
      "ayesha.khan@example.com,2025-02-30,Stapler,1,",
      "ayesha.khan@example.com,2025-01-06,No Such Thing,1,",
      "ayesha.khan@example.com,2025-01-07,Stapler,3,",
    ]);
    expect(await count("test-a")).toBe(250);
    expect(await status(alice, id)).toMatchObject({ state: "running", finished: false, rows_total: 5, rows_done: 0, rows_not_processed: 5 });

    expect(await deliver(sent)).toEqual({ acked: ["m0"], retried: [] });
    const s = await status(alice, id);
    expect(s).toMatchObject({ state: "finished", finished: true, rows_done: 2, rows_failed: 3, rows_not_processed: 0, rows_left: [] });
    expect(s.failures).toEqual([
      { row: 3, reason: 'No customer has the email "nobody@example.com".' },
      { row: 4, reason: expect.stringContaining("2025-02-30") },
      { row: 5, reason: 'No product is called "No Such Thing".' },
    ]);
    const lines = await asCompany(world.shared.query, "test-a",
      `select o.import_row, o.order_date::text as day, p.name, i.quantity, i.unit_price::float8 as price, p.list_price::float8 as list
       from public.orders o join public.order_items i on i.org_id = o.org_id and i.order_id = o.id
       join public.products p on p.org_id = o.org_id and p.id = i.product_id where o.import_id = $1 order by 1`, [id]);
    expect(lines).toEqual([
      expect.objectContaining({ import_row: 2, day: "2025-01-05", name: "Desk Lamp", quantity: 2, price: 1500.5 }),
      expect.objectContaining({ import_row: 6, day: "2025-01-07", name: "Stapler", quantity: 3, price: lines[1].list }), // no price given
    ]);
  });

  it("spans several messages, and the latest import is found without its ID", async () => {
    const id = await start(alice, good(120));
    expect(sent.map((m) => m.rows.length)).toEqual([50, 50, 20]);
    await deliver(sent.slice(0, 2));
    expect(await status(alice)).toMatchObject({ import_id: id, state: "running", rows_done: 100, rows_not_processed: 20 });
    await deliver(sent.slice(2));
    expect(await status(alice)).toMatchObject({ import_id: id, state: "finished", rows_done: 120 });
    expect(await count("test-a")).toBe(370);
  });

  it("keeps the answer small when many rows fail", async () => {
    await start(alice, [...Array(60).fill("x@example.com,2025-01-01,Stapler,1,"), ...Array(40).fill("ayesha.khan@example.com,x,Stapler,1,")]);
    await deliver(sent);
    const r = await callTool(alice, "get_import_status");
    expect(r.structuredContent!.failures).toHaveLength(10);
    expect(r.structuredContent!.failure_kinds).toEqual([{ problem: "unknown_customer", rows: 60 }, { problem: "bad_date", rows: 40 }]);
    expect(r.content[0].text).toContain("and 90 more");
    expect(r.content[0].text.length).toBeLessThan(2000);
  });

  it("really runs through a queue", { timeout: 60000 }, async () => {
    bindings.ORDER_IMPORTS = realQueue; // Miniflare's queue, which calls queue() by itself
    const id = await start(alice, good(70));
    await vi.waitFor(async () => expect((await status(alice, id)).state).toBe("finished"), { timeout: 40000, interval: 500 });
    expect(await status(alice, id)).toMatchObject({ rows_done: 70, rows_failed: 0 });
    expect(await count("test-a")).toBe(320);
  });
});

describe("a repeat never makes a second order", () => {
  it("the same message twice, and twice in one batch", async () => {
    await start(alice, good(30));
    await deliver([sent[0], sent[0]]);
    await deliver(sent);
    expect(await count("test-a")).toBe(280);
    expect(await count("test-a", "order_items")).toBe((await count("test-b", "order_items")) + 30);
    expect(await status(alice)).toMatchObject({ rows_done: 30, rows_failed: 0 });
  });

  it("the same message handled five times at the same moment", async () => {
    await start(alice, good(50));
    const results = await Promise.all(Array.from({ length: 5 }, () => deliver(sent)));
    // One that met a lock problem may ask for a retry; none may add an order.
    expect(results.some((r) => r.acked.length === 1)).toBe(true);
    expect(await count("test-a")).toBe(300);
  });

  it("the tool called again with the same file starts nothing", async () => {
    const id = await start(alice, good(3));
    const again = await callTool(alice, "bulk_import_orders", { csv: csv(good(3)).replaceAll("\n", "\r\n") });
    expect(again.structuredContent).toEqual({ import_id: id, already_imported: true, rows_queued: 0, rows_not_queued: 0 });
    await deliver(sent);
    expect((await callTool(alice, "bulk_import_orders", { csv: csv(good(3)) })).structuredContent!.already_imported).toBe(true);
    expect(sent).toHaveLength(1);
    // Another company may import the very same file.
    expect((await callTool(carol, "bulk_import_orders", { csv: csv(good(3)) })).structuredContent!.already_imported).toBe(false);
  });

  it("two calls with the same file at the same moment start one import", async () => {
    const both = await Promise.all([1, 2].map(() => callTool(alice, "bulk_import_orders", { csv: csv(good(3)) })));
    expect(both.map((r) => r.structuredContent!.already_imported).sort()).toEqual([false, true]);
    expect(await count("test-a", "imports")).toBe(1);
  });

  it("a file whose rows all failed may be sent again", async () => {
    await start(alice, good(3));
    await deliver(sent, IMPORT_DLQ);
    expect((await callTool(alice, "bulk_import_orders", { csv: csv(good(3)) })).structuredContent!.already_imported).toBe(false);
  });
});

describe("when something breaks", () => {
  it("the database fails: nothing is half saved, the message comes back, and then it works", async () => {
    await start(alice, good(5));
    await world.shared.query("revoke insert on public.order_items from stockroom_app");
    try {
      expect(await deliver(sent)).toEqual({ acked: [], retried: ["m0"] });
    } finally {
      await world.shared.query("grant insert on public.order_items to stockroom_app");
    }
    expect(await count("test-a")).toBe(250);
    expect(await status(alice)).toMatchObject({ state: "running", rows_done: 0, rows_failed: 0 });
    expect(await deliver(sent, IMPORT_QUEUE, 2)).toEqual({ acked: ["m0"], retried: [] });
    expect(await count("test-a")).toBe(255);
  });

  it("one bad message does not hold up the others", async () => {
    await start(alice, good(100));
    const result = await deliver([{ hello: "world" }, sent[0], { ...sent[1], tenant: { orgId: "a:b", userId: "x", requestId: "r" } }, sent[1]]);
    expect(result).toEqual({ acked: ["m0", "m1", "m2", "m3"], retried: [] });
    expect(await status(alice)).toMatchObject({ state: "finished", rows_done: 100 });
  });

  it("out of retries: the dead-letter consumer fails those rows, so the import finishes", async () => {
    await start(alice, good(70));
    await deliver([sent[0]]);
    // sent[0] also lands there: it was saved, but its last answer was lost. Saved rows stay saved.
    await deliver(sent, IMPORT_DLQ);
    const s = await status(alice);
    expect(s).toMatchObject({ state: "finished", rows_done: 50, rows_failed: 20, failure_kinds: [{ problem: "gave_up", rows: 20 }] });
    // A late copy on the main queue cannot bring a failed row back: the user was told to import it again.
    await deliver(sent);
    expect(await count("test-a")).toBe(300);
  });

  it("the queue refuses the messages: the rows are failed, not left waiting", async () => {
    let calls = 0;
    bindings.ORDER_IMPORTS = { sendBatch: async () => { calls++; throw new Error("down"); } } as unknown as Queue;
    const r = await callTool(alice, "bulk_import_orders", { csv: csv(good(3)) });
    expect(calls).toBe(1);
    expect(r.structuredContent).toMatchObject({ rows_queued: 0, rows_not_queued: 3 });
    expect(await status(alice)).toMatchObject({ state: "finished", rows_failed: 3, failure_kinds: [{ problem: "not_queued", rows: 3 }] });
  });

  it("messages that disappeared: after two days the import says which rows are left", async () => {
    const id = await start(alice, good(120));
    await deliver([sent[1]]);
    await asCompany(world.shared.query, "test-a", "update public.imports set created_at = now() - interval '49 hours' where org_id = 'test-a'");
    expect(await status(alice, id)).toMatchObject({ state: "stalled", finished: true, rows_done: 50, rows_left: ["2-51", "102-121"] });
  });

  it("waits longer after each try, and never more than an hour", () => {
    expect([1, 2, 3, 4, 5, 20].map(retryDelay)).toEqual([10, 20, 40, 80, 160, 3600]);
  });
});

describe("authority when the work runs", () => {
  it("a plain member cannot start an import", async () => {
    const r = await callTool(bob, "bulk_import_orders", { csv: csv(good(1)) });
    expect(r.content[0].text).toMatch(/^403/);
    expect(sent).toEqual([]);
    expect(await count("test-a", "imports")).toBe(0);
  });

  // REMOVED MID-IMPORT: the first message is saved, the rest are refused.
  it("removed mid-import: the remaining rows are refused, and stay refused", async () => {
    await start(alice, good(120));
    await deliver([sent[0]]);
    await removeFrom("u-alice", "test-a");
    try {
      expect(await deliver(sent.slice(1))).toEqual({ acked: ["m0", "m1"], retried: [] });
      expect(await count("test-a")).toBe(300);
      const [row] = await asCompany(world.shared.query, "test-a", "select refused_reason from public.imports where org_id = 'test-a'");
      expect(row.refused_reason).toContain("no longer a member");
    } finally {
      await addAdmin("m1", "u-alice", "test-a");
    }
    // Back in the company, but the stopped import does not start again by itself.
    await deliver(sent);
    expect(await count("test-a")).toBe(300);
    expect(await status(alice)).toMatchObject({
      state: "refused", finished: true, rows_done: 50, rows_not_processed: 70, rows_left: ["52-121"],
      stopped_because: expect.stringContaining("no longer a member"),
    });
  });

  it("demoted mid-import: the same", async () => {
    await start(alice, good(60));
    await deliver([sent[0]]);
    await setRole("u-alice", "test-a", "member");
    try {
      await deliver(sent.slice(1));
      expect(await count("test-a")).toBe(300);
      expect(await status(alice)).toMatchObject({ state: "refused", stopped_because: expect.stringContaining("no longer an admin") });
    } finally {
      await setRole("u-alice", "test-a", "admin");
    }
  });
});

describe("tenant isolation", () => {
  // Also with a role that skips row-level security, so that only the queries keep companies apart.
  it.each([["both guards", false], ["the queries alone", true]])("an import cannot write into another company (%s)", async (_name, bypass) => {
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    const id = await start(alice, good(3));
    const [message] = sent;
    // A message that names company B (carol is really its admin), but carries A's import.
    await deliver([{ ...message, tenant: { ...message.tenant, orgId: "test-b", userId: "u-carol" } }]);
    // The same through the dead-letter queue, and with a colleague's name on it.
    await deliver([{ ...message, tenant: { ...message.tenant, orgId: "test-b", userId: "u-carol" } }], IMPORT_DLQ);
    await addAdmin("m99", "u-carol", "test-a");
    await deliver([{ ...message, tenant: { ...message.tenant, userId: "u-carol" } }]);
    await removeFrom("u-carol", "test-a");
    // The hardest case: one person who is an admin of both companies.
    await addAdmin("m98", "u-alice", "test-b");
    await deliver([{ ...message, tenant: { ...message.tenant, orgId: "test-b" } }]);
    await removeFrom("u-alice", "test-b");
    expect([await count("test-a"), await count("test-b"), await count("test-b", "import_rows")]).toEqual([250, 250, 0]);
    expect(await status(alice, id)).toMatchObject({ state: "running", rows_done: 0, rows_failed: 0 });
  });

  it.each([["both guards", false], ["the queries alone", true]])("another company's names are not found (%s)", async (_name, bypass) => {
    const run = (sql: string) => asCompany(world.shared.query, "test-a", sql);
    await run("insert into public.customers (org_id, id, name, email, city) values ('test-a', 900, 'x', 'buyer@only-a.example', 'x')");
    await run("insert into public.products (org_id, id, category_id, name, list_price) values ('test-a', 900, 1, 'Secret Gadget', 5)");
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    await start(carol, ["buyer@only-a.example,2025-01-01,Stapler,1,", "ayesha.khan@example.com,2025-01-01,Secret Gadget,1,"]);
    await deliver(sent);
    expect((await status(carol)).failure_kinds).toEqual([{ problem: "unknown_customer", rows: 1 }, { problem: "unknown_product", rows: 1 }]);
  });

  it.each([["both guards", false], ["the queries alone", true]])("a status is only for the person who imported (%s)", async (_name, bypass) => {
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    const id = await start(alice, good(1));
    const nobodys = await callTool(carol, "get_import_status", { import_id: crypto.randomUUID() });
    for (const who of [bob, carol]) {
      const r = await callTool(who, "get_import_status", { import_id: id });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toBe(nobodys.content[0].text);
      expect((await callTool(who, "get_import_status")).content[0].text).toContain("not imported anything");
    }
  });

  it("an enterprise company's import lands in its own database", async () => {
    await start(erin, good(4));
    await deliver(sent);
    expect(await count("test-e")).toBe(254);
    expect(await status(erin)).toMatchObject({ state: "finished", rows_done: 4 });
    const [inShared] = await asCompany(world.shared.query, "test-e", "select count(*)::int as n from public.imports where org_id = 'test-e'");
    expect(inShared.n).toBe(0);
  });

  it("the tool takes no company, and the envelope comes from the token", async () => {
    const smuggled = await callTool(alice, "bulk_import_orders", { csv: csv(good(1)), org_id: "test-b" }).catch(() => ({ isError: true }));
    expect(smuggled.isError).toBe(true);
    await start(alice, good(1));
    expect(sent[0].tenant).toMatchObject({ orgId: "test-a", userId: "u-alice" });
  });
});
