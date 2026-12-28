// Events from the change in Neon to the subscriber's address. The queue's messages are caught and delivered
// by hand, so a test can deliver them twice, late, or after somebody was removed.
import { env } from "cloudflare:workers";
import { createExecutionContext, createMessageBatch, getQueueResult, runInDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eventRetryDelay, SWEEPER } from "../src/event-delivery";
import { CALLBACK_FAILED, EVENTS, MAX_TTL_MS, NOT_FOUND, RESOURCE_EXHAUSTED, UNSUPPORTED } from "../src/events-extension";
import worker from "../src/index";
import { namesOf } from "../src/environments";
import { forTenant } from "../src/db";
import { createOrder } from "../src/sales";
import { TASKS } from "../src/tasks";
import { userStateOf } from "../src/tenant";
import { MAX_SUBSCRIPTIONS, type Subscription } from "../src/user-state";
import { call, callModern, callTool, type Claims } from "./helpers";
import { asCompany, ownerUrl } from "./helpers.db";
import { fakeInternet, SECRET, SECRET_2 } from "./receiver";
import { alice, bob, carol, connectorUrl, erin, freshData, settings, setupTenancyAuth, setupTenancyData, teardownTenancyData, zoeInA, zoeInE, type World } from "./tenancy/world";

const { eventDlq: EVENT_DLQ, eventQueue: EVENT_QUEUE } = namesOf("development");

const HOOK = "https://hooks.receiver.dev/a";
type Message = { type: string; tenant: { orgId: string; userId: string }; event_id?: string; subscription_id?: string };
const bindings = env as unknown as { EVENTS: Queue };
const realQueue = bindings.EVENTS;
let world: World;
let sent: Message[] = [];
let net: ReturnType<typeof fakeInternet>;

beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
beforeEach(async () => {
  await freshData(world);
  sent = [];
  net = fakeInternet();
  bindings.EVENTS = {
    send: async (body: Message) => { sent.push(structuredClone(body)); },
    sendBatch: async (messages: Iterable<{ body: Message }>) => { for (const m of messages) sent.push(structuredClone(m.body)); },
  } as unknown as Queue;
});
afterEach(() => {
  vi.restoreAllMocks();
  bindings.EVENTS = realQueue;
  settings.DEV_DATABASE_URL = connectorUrl;
});
afterAll(() => teardownTenancyData(world));

async function deliver(bodies: unknown[], { queue = EVENT_QUEUE, attempts = 1 } = {}) {
  const batch = createMessageBatch(queue, bodies.map((body, i) => ({ id: `m${i}`, timestamp: new Date(), attempts, body })));
  await worker.queue(batch, env);
  const result = await getQueueResult(batch, createExecutionContext());
  return { acked: result.explicitAcks.length, retried: result.retryMessages.length };
}
// Everything that is on the queue, and what that puts on the queue, until it is empty.
async function drain() {
  const all: Message[] = [];
  while (sent.length > 0) {
    const now = sent.splice(0);
    all.push(...now);
    await deliver(now);
  }
  return all;
}
const rpc = (who: Claims, method: string, params: Record<string, unknown> = {}) =>
  callModern(who, method, params, { extensions: { [EVENTS]: {} } }).then((r) => r.body);
const ok = async (who: Claims, method: string, params: Record<string, unknown> = {}) => {
  const { result, error } = await rpc(who, method, params);
  if (error) throw new Error(JSON.stringify(error));
  return result;
};
const subscribe = (who: Claims, name = "order.created", more: Record<string, unknown> = {}, delivery: Record<string, unknown> = {}) =>
  ok(who, "events/subscribe", { name, arguments: {}, delivery: { mode: "webhook", url: HOOK, secret: SECRET, ...delivery }, cursor: null, ...more });
const poll = (who: Claims, name = "order.created", more: Record<string, unknown> = {}) => ok(who, "events/poll", { name, arguments: {}, ...more });
const order = async (who: Claims, quantity = 1, order_date = "2026-12-05") => {
  const r = await callTool(who, "create_order", { customer_email: "ayesha.khan@example.com", order_date, items: [{ product: "Stapler", quantity }] });
  expect(r.isError, r.content[0].text).toBeFalsy();
  return r.structuredContent!.order as { order_id: number; order_date: string; total: number; customer: string };
};
const recent = async (who: Claims, args: Record<string, unknown> = {}) =>
  (await callTool(who, "list_recent_events", args)).structuredContent!.events as { event_id: string; name: string; data: Record<string, any> }[];
const dbOf = (org: string) => (org === "test-e" ? world.dedicated : world.shared).query;
const sql = (org: string, text: string, params: unknown[] = []) => asCompany(dbOf(org), org, text, params);
const setTarget = (who: Claims, monthly_revenue_target: number | null) => callTool(who, "update_company_playbook", { monthly_revenue_target });
const monthTotal = async (org: string, month: string) =>
  Number((await sql(org, `select sum(i.quantity * i.unit_price)::float8 as n from public.orders o join public.order_items i on i.org_id = o.org_id and i.order_id = o.id
    where o.org_id = $1 and to_char(o.order_date, 'YYYY-MM') = $2`, [org, month]))[0].n);
const removeFrom = (user: string, org: string) =>
  env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind(user, org).run();
const addTo = (id: string, user: string, org: string) =>
  env.AUTH_DB.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,\'member\',?4)')
    .bind(id, org, user, new Date().toISOString()).run();
const stateOf = (who: Claims) => userStateOf(env, { orgId: String(who.org_id), userId: String(who.sub) });
const stored = (who: Claims) => runInDurableObject(stateOf(who), (_o, { storage }) => [...storage.kv.list<Subscription>({ prefix: "sub:" })].map(([, s]) => s));

describe("what is announced", () => {
  it("one small event per new order, without personal data", async () => {
    const saved = await order(alice, 3);
    const [event, ...rest] = await recent(bob); // every member may see it, not only who made the order
    expect(rest).toEqual([]);
    expect(event.name).toBe("order.created");
    expect(event.data).toEqual({ order_id: saved.order_id, order_date: "2026-12-05", total: saved.total, currency: "USD", customer_name: saved.customer });
    expect(JSON.stringify(event)).not.toContain("@");
    expect(sent).toEqual([{ type: "publish", tenant: { orgId: "test-a", userId: "u-alice", requestId: expect.any(String), plan: "team" } }]);
  });

  it("a submitted draft too, and only once when the submit is repeated", async () => {
    await callTool(bob, "add_to_draft", { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 1 }] });
    await Promise.all([callTool(bob, "submit_draft"), callTool(bob, "submit_draft")]);
    expect(await recent(bob)).toHaveLength(1);
  });

  it("an order that is rolled back has no event", async () => {
    const attempt = forTenant({ env, orgId: "test-a" }, async (query) => {
      await createOrder(query, "test-a", { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 1 }] });
      expect(await query("select 1 from public.events where org_id = 'test-a'")).toHaveLength(1); // it was there
      throw new Error("something later in the transaction fails");
    });
    await expect(attempt).rejects.toThrow();
    expect(await recent(alice)).toEqual([]);
    expect((await callTool(alice, "create_order", { customer_email: "ayesha.khan@example.com", items: [{ product: "No Such", quantity: 1 }] })).isError).toBe(true);
    expect(await recent(alice)).toEqual([]);
  });

  it("orders made at the same moment get numbers without a hole or a double", async () => {
    await Promise.all(Array.from({ length: 10 }, () => order(alice))); // each is two calls: 20 is the limit
    const rows = await sql("test-a", "select seq::int as seq from public.events where org_id = $1 order by seq", ["test-a"]);
    expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
  });

  it("the connector cannot rewrite or remove what happened", async () => {
    await order(alice);
    await expect(asCompany(world.app.query, "test-a", "update public.events set data = '{}' where org_id = 'test-a'")).rejects.toThrow(/permission denied/);
    await expect(asCompany(world.app.query, "test-a", "delete from public.events where org_id = 'test-a'")).rejects.toThrow(/permission denied/);
  });
});

describe("the monthly target", () => {
  const reached = async (who: Claims) => (await recent(who, { name: "sales.threshold_reached" })).map((e) => e.data);

  it("is announced by the order that reaches it, once", async () => {
    const before = await monthTotal("test-a", "2026-12");
    const { total: price } = await order(alice, 1); // one stapler
    await setTarget(alice, before + 3 * price);
    await order(alice, 1);
    expect(await reached(alice)).toEqual([]);
    await order(alice, 1); // exactly the target
    expect(await reached(alice)).toEqual([{ month: "2026-12", total: Math.round((before + 3 * price) * 100) / 100, threshold: before + 3 * price, currency: "USD" }]);
    await order(alice, 5);
    expect(await reached(alice)).toHaveLength(1);
  });

  it("two orders at the same moment announce it once", async () => {
    await setTarget(alice, (await monthTotal("test-a", "2026-12")) + 1);
    await Promise.all(Array.from({ length: 8 }, () => order(alice)));
    expect(await reached(alice)).toHaveLength(1);
  });

  it("a higher target can be reached again, a lower one cannot, and another month counts by itself", async () => {
    const before = await monthTotal("test-a", "2026-12");
    await setTarget(alice, before);
    await order(alice);
    await setTarget(alice, before - 10);
    await order(alice);
    expect(await reached(alice)).toHaveLength(1);
    await setTarget(alice, before + 1);
    await order(alice);
    expect(await reached(alice)).toHaveLength(2);
    await setTarget(alice, 1);
    await order(alice, 1, "2020-03-01"); // a month without any other order
    expect((await reached(alice))[0]).toMatchObject({ month: "2020-03", threshold: 1 });
  });

  it("without a target nothing is announced", async () => {
    await order(alice, 1000);
    await setTarget(alice, null);
    await order(alice, 1000);
    expect(await reached(alice)).toEqual([]);
  });

  it("an import can reach it for this month, and is quiet about its orders and about old months", async () => {
    await setTarget(alice, 1);
    const today = String((await sql("test-a", "select current_date::text as d"))[0].d);
    const run = async (rows: string[]) => {
      await callTool(alice, "bulk_import_orders", { csv: ["customer_email,order_date,product,quantity", ...rows].join("\n") });
      await vi.waitFor(async () => expect((await callTool(alice, "get_import_status")).structuredContent!.finished).toBe(true), { timeout: 20000, interval: 200 });
    };
    await run(["ayesha.khan@example.com,2025-03-01,Stapler,1"]);
    expect(await recent(alice)).toEqual([]);
    await run([`ayesha.khan@example.com,${today},Stapler,1`]);
    expect((await recent(alice)).map((e) => [e.name, e.data.month])).toEqual([["sales.threshold_reached", today.slice(0, 7)]]);
  });
});

describe("what an app is told", () => {
  it("that the server has events, in both places apps look, on the new and the old protocol", async () => {
    const { capabilities } = await ok(alice, "server/discover");
    expect(capabilities.extensions).toHaveProperty([EVENTS]);
    expect(capabilities).toHaveProperty("events");
    const old = await call(alice, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "old", version: "1" } });
    expect(old.body.result.capabilities).toHaveProperty("events");
    expect((await call(alice, "events/list", {})).body.result.events).toHaveLength(2);
  });

  it("which events there are", async () => {
    const { events, resultType } = await ok(alice, "events/list");
    expect(resultType).toBe("complete");
    expect(events.map((e: { name: string }) => e.name)).toEqual(["order.created", "sales.threshold_reached"]);
    for (const e of events) {
      expect(e).toMatchObject({ delivery: ["webhook", "poll"], inputSchema: { type: "object", additionalProperties: false }, payloadSchema: { type: "object" } });
      expect(e.description).toMatch(/call [a-z_]+/); // what to do next
    }
  });
});

describe("polling", () => {
  it("starts from now, then brings each event once, in order", async () => {
    await order(alice);
    const first = await poll(bob);
    expect(first).toMatchObject({ resultType: "complete", events: [], hasMore: false, truncated: false, nextPollMs: 30000 });
    const [a, b, c] = [await order(alice), await order(alice), await order(alice)];
    const page = await poll(bob, "order.created", { cursor: first.cursor, maxEvents: 2 });
    expect(page.events.map((e: any) => e.data.order_id)).toEqual([a.order_id, b.order_id]);
    expect(page.hasMore).toBe(true);
    const rest = await poll(bob, "order.created", { cursor: page.cursor });
    expect(rest.events.map((e: any) => e.data.order_id)).toEqual([c.order_id]);
    expect((await poll(bob, "order.created", { cursor: rest.cursor })).events).toEqual([]);
    // The same IDs as everywhere else.
    expect((await recent(bob)).map((e) => e.event_id)).toContain(rest.events[0].eventId);
  });

  it("the place moves on when only the other kind of event happened", async () => {
    const start = await poll(bob, "sales.threshold_reached");
    await order(alice);
    const next = await poll(bob, "sales.threshold_reached", { cursor: start.cursor });
    expect(next.events).toEqual([]);
    expect(next.cursor).not.toBe(start.cursor);
  });

  it("maxAgeMs leaves old events out and says so", async () => {
    const { cursor } = await poll(bob);
    await order(alice);
    await sql("test-a", "update public.events set occurred_at = now() - interval '1 hour' where org_id = $1", ["test-a"]);
    const fresh = await order(alice);
    const page = await poll(bob, "order.created", { cursor, maxAgeMs: 60_000 });
    expect(page.events.map((e: any) => e.data.order_id)).toEqual([fresh.order_id]);
    expect(page.truncated).toBe(true);
  });

  it("says what is wrong with a bad request", async () => {
    const code = async (params: Record<string, unknown>) => (await rpc(alice, "events/poll", params)).error.code;
    expect(await code({ name: "order.deleted" })).toBe(NOT_FOUND);
    expect(await code({ name: "toString" })).toBe(NOT_FOUND);
    expect(await code({ name: "order.created", arguments: { org_id: "test-b" } })).toBe(-32602);
    expect(await code({ name: "order.created", cursor: "x" })).toBe(-32602);
  });
});

describe("a webhook subscription", () => {
  it("asks the address first, then delivers each event signed, with the same ID as the other ways", async () => {
    const made = await subscribe(bob);
    expect(net.posts).toHaveLength(1);
    expect(net.posts[0].body.type).toBe("verification");
    expect(net.posts[0].signedWith).toEqual([SECRET]);
    const saved = await order(alice);
    await drain();
    const [event] = net.events();
    expect(net.events()).toHaveLength(1);
    expect(event.signedWith).toEqual([SECRET]);
    expect(event.headers.get("x-mcp-subscription-id")).toBe(made.id);
    expect(event.headers.get("webhook-id")).toMatch(/^msg_[A-Za-z0-9-]+$/);
    expect(event.body).toMatchObject({ name: "order.created", data: { order_id: saved.order_id }, cursor: expect.any(String) });
    expect(event.body.eventId).toBe((await recent(alice))[0].event_id);
    // The place that came with it is good for polling on.
    expect((await poll(bob, "order.created", { cursor: event.body.cursor })).events).toEqual([]);
    expect(await sql("test-a", "select 1 from public.events where org_id = $1 and published_at is null", ["test-a"])).toEqual([]);
  });

  it("only brings the kind of event that was asked for", async () => {
    await subscribe(bob, "sales.threshold_reached");
    await setTarget(alice, 1);
    await order(alice);
    await drain();
    expect(net.events().map((p) => p.body.name)).toEqual(["sales.threshold_reached"]);
  });

  it("an address that does not answer the question gets nothing", async () => {
    net.answer = () => new Response("hello");
    const { error } = await rpc(bob, "events/subscribe", { name: "order.created", delivery: { mode: "webhook", url: HOOK, secret: SECRET } });
    expect(error).toMatchObject({ code: CALLBACK_FAILED, data: { reason: "challenge_failed" } });
    await order(alice);
    await drain();
    expect(net.events()).toEqual([]);
  });

  it("refuses a bad address, secret or way of delivery before sending anything", async () => {
    const code = async (delivery: Record<string, unknown>) =>
      (await rpc(bob, "events/subscribe", { name: "order.created", delivery: { mode: "webhook", url: HOOK, secret: SECRET, ...delivery } })).error.code;
    expect(await code({ url: "http://hooks.receiver.dev/a" })).toBe(-32602);
    expect(await code({ url: "https://127.0.0.1/a" })).toBe(-32602);
    expect(await code({ secret: "whsec_c2hvcnQ=" })).toBe(-32602);
    expect(await code({ mode: "push" })).toBe(UNSUPPORTED);
    expect((await rpc(bob, "events/subscribe", { name: "order.created", cursor: "x", delivery: { mode: "webhook", url: HOOK, secret: SECRET } })).error.code).toBe(-32602);
    net.addresses = ["10.0.0.1"];
    expect(await code({})).toBe(-32602);
    expect(net.posts).toEqual([]);
  });

  it("a name that starts to lead to a private address gets nothing more", async () => {
    await subscribe(bob);
    net.addresses = ["169.254.169.254"];
    await order(alice);
    await drain();
    expect(net.events()).toEqual([]);
  });

  it("a refresh keeps the subscription, asks nothing again, and both secrets sign for a while", async () => {
    const first = await subscribe(bob, "order.created", { ttlMs: 600_000 });
    expect(Date.parse(first.refreshBefore) - Date.now()).toBeLessThanOrEqual(600_000);
    const again = await subscribe(bob, "order.created", { cursor: first.cursor, ttlMs: null }, { secret: SECRET_2 });
    expect(again.id).toBe(first.id);
    expect(again.deliveryStatus).toEqual({ active: true, lastError: null, lastDeliveryAt: null });
    expect(Date.parse(again.refreshBefore) - Date.now()).toBeLessThanOrEqual(MAX_TTL_MS); // never without an end
    expect(net.posts).toHaveLength(1);
    await order(alice);
    await drain();
    expect(net.events()[0].signedWith).toEqual([SECRET, SECRET_2]);
  });

  it("asks a very short life to be longer, and at most 10 are allowed", async () => {
    const { refreshBefore } = await subscribe(bob, "order.created", { ttlMs: 1 });
    expect(Date.parse(refreshBefore) - Date.now()).toBeGreaterThan(200_000);
    for (let i = 1; i < MAX_SUBSCRIPTIONS; i++) await subscribe(bob, "order.created", {}, { url: `${HOOK}${i}` });
    const { error } = await rpc(bob, "events/subscribe", { name: "order.created", delivery: { mode: "webhook", url: `${HOOK}x`, secret: SECRET } });
    expect(error).toMatchObject({ code: RESOURCE_EXHAUSTED, data: { limit: "subscriptions", max: 10 } });
  });

  it("cannot be used to send many questions to strangers", async () => {
    net.answer = () => new Response("no");
    const codes: number[] = [];
    for (let i = 0; i < 25; i++) codes.push((await rpc(bob, "events/subscribe", { name: "order.created", delivery: { mode: "webhook", url: `${HOOK}${i}`, secret: SECRET } })).error.code);
    expect(net.posts).toHaveLength(20);
    expect(codes.slice(20)).toEqual(Array(5).fill(RESOURCE_EXHAUSTED));
  });

  it("starts from an older place when the app gives one", async () => {
    const { cursor } = await poll(bob);
    const missed = [await order(alice), await order(alice)];
    await drain();
    await subscribe(bob, "order.created", { cursor });
    await drain();
    expect(net.events().map((p) => p.body.data.order_id).sort()).toEqual(missed.map((o) => o.order_id).sort());
  });

  it("an event that is published while the address is being asked is not lost", async () => {
    const plain = net.answer;
    net.answer = async (p) => {
      net.answer = plain;
      await order(alice);
      await drain(); // published before the subscription exists
      return plain(p);
    };
    const { cursor } = await poll(bob);
    await subscribe(bob, "order.created", { cursor });
    await drain();
    expect(net.events()).toHaveLength(1);
  });

  it("stops when the app unsubscribes, and when its time is over", async () => {
    await subscribe(bob);
    await ok(bob, "events/unsubscribe", { name: "order.created", arguments: {}, delivery: { url: HOOK } });
    expect((await rpc(bob, "events/unsubscribe", { name: "order.created", delivery: { url: HOOK } })).error.code).toBe(NOT_FOUND);
    await subscribe(bob);
    await runInDurableObject(stateOf(bob), (_o, { storage: { kv } }) => {
      for (const [key, s] of [...kv.list<Subscription>({ prefix: "sub:" })]) kv.put(key, { ...s, expires_at: Date.now() - 1 });
    });
    await order(alice);
    await drain();
    expect(net.events()).toEqual([]);
    await runInDurableObject(stateOf(bob), (_o, { storage }) => storage.kv.delete("writes"));
    await runDurableObjectAlarm(stateOf(bob));
    expect(await stored(bob)).toEqual([]);
  });

  it("the clean-up of a draft leaves a live subscription alone", async () => {
    await callTool(bob, "add_to_draft", { items: [{ product: "Stapler", quantity: 1 }] });
    await subscribe(bob);
    await runInDurableObject(stateOf(bob), (_o, { storage: { kv } }) => kv.put("draft", { ...kv.get<object>("draft"), updated_at: 0 }));
    await runDurableObjectAlarm(stateOf(bob));
    expect(await stored(bob)).toHaveLength(1);
    expect(await stateOf(bob).getDraft()).toBeNull();
  });
});

describe("a duplicate is harmless", () => {
  it("the same messages again send nothing", async () => {
    await subscribe(bob);
    await order(alice);
    const all = await drain();
    expect(all.map((m) => m.type)).toEqual(["publish", "deliver"]);
    await deliver([...all, ...all]);
    await drain();
    expect(net.events()).toHaveLength(1);
  });

  it("publishing that stops half way is done again without a second delivery", async () => {
    await subscribe(bob);
    await order(alice);
    const [publish] = sent.splice(0);
    const queue = bindings.EVENTS;
    bindings.EVENTS = { sendBatch: async () => { throw new Error("queue down"); } } as unknown as Queue;
    expect(await deliver([publish])).toEqual({ acked: 0, retried: 1 });
    bindings.EVENTS = queue;
    await deliver([publish]);
    await sql("test-a", "update public.events set published_at = null where org_id = $1", ["test-a"]); // the mark was lost
    await deliver([publish]);
    expect(sent.map((m) => m.type)).toEqual(["deliver", "deliver"]);
    await deliver([sent[0]]);
    await deliver([sent[1]]);
    expect(net.events()).toHaveLength(1);
  });

  it("two copies at the very same moment carry the same IDs, so the receiver can drop one", async () => {
    await subscribe(bob);
    await order(alice);
    await deliver(sent.splice(0));
    const copy = sent.splice(0)[0];
    await deliver([copy, copy]);
    expect(new Set(net.events().map((p) => `${p.body.eventId} ${p.headers.get("webhook-id")}`)).size).toBe(1);
  });
});

describe("when something breaks", () => {
  it("a receiver that fails is tried again with the same message ID, and later events do not wait for it", async () => {
    await subscribe(bob);
    const plain = net.answer;
    net.answer = () => new Response("down", { status: 503 });
    await order(alice);
    await deliver(sent.splice(0));
    const [first] = sent.splice(0);
    expect(await deliver([first])).toEqual({ acked: 0, retried: 1 });
    net.answer = plain;
    await order(alice);
    await drain();
    const [failed, second] = net.events();
    // The place given with the second event stays before the first one, which has not arrived.
    expect((await poll(bob, "order.created", { cursor: second.body.cursor })).events).toHaveLength(2);
    expect((await subscribe(bob)).deliveryStatus.active).toBe(true);
    expect(await deliver([first], { attempts: 2 })).toEqual({ acked: 1, retried: 0 });
    const again = net.events()[2];
    expect(again.body.eventId).toBe(failed.body.eventId);
    expect(again.headers.get("webhook-id")).toBe(failed.headers.get("webhook-id"));
    expect((await poll(bob, "order.created", { cursor: again.body.cursor })).events).toHaveLength(1);
  });

  it("gives up after 5 tries, or at once when the receiver says 410", async () => {
    await subscribe(bob);
    for (const [status, attempts] of [[500, 5], [410, 1]]) {
      net.answer = () => new Response("", { status });
      await order(alice);
      await deliver(sent.splice(0));
      expect(await deliver(sent.splice(0), { attempts })).toEqual({ acked: 1, retried: 0 });
    }
    expect((await stored(bob))[0].pending).toEqual([]);
    expect((await subscribe(bob)).deliveryStatus).toMatchObject({ lastError: "http_4xx", failedSince: expect.any(String) });
    expect([1, 2, 3, 4].map(eventRetryDelay)).toEqual([10, 30, 90, 270]);
  });

  it("an order is saved although the queue is down, and the hourly check sends its event", async () => {
    await subscribe(bob);
    const queue = bindings.EVENTS;
    bindings.EVENTS = { send: async () => { throw new Error("queue down"); } } as unknown as Queue;
    await order(alice);
    bindings.EVENTS = queue;
    expect(sent).toEqual([]);
    await worker.scheduled({} as ScheduledController, env);
    expect(sent.map((m) => [m.type, m.tenant.orgId, m.tenant.userId]).sort()).toEqual(["test-a", "test-b", "test-e"].map((org) => ["publish", org, SWEEPER]));
    await drain();
    expect(net.events()).toHaveLength(1);
  });

  it("the database fails: the message comes back", async () => {
    await subscribe(bob);
    await order(alice);
    await world.shared.query("revoke select on public.events from stockroom_app");
    try {
      expect(await deliver(sent)).toEqual({ acked: 0, retried: 1 });
    } finally {
      await world.shared.query("grant select on public.events to stockroom_app");
    }
    await drain();
    expect(net.events()).toHaveLength(1);
  });

  it("the dead-letter queue gives an event up, and a damaged message is dropped", async () => {
    await subscribe(bob);
    await order(alice);
    await deliver(sent.splice(0));
    expect(await deliver(sent, { queue: EVENT_DLQ })).toEqual({ acked: 1, retried: 0 });
    await drain();
    expect(net.events()).toEqual([]);
    expect((await stored(bob))[0].pending).toEqual([]);
    expect(await deliver([{ hello: 1 }, { type: "publish", tenant: { orgId: "a:b", userId: "x", requestId: "r" } }])).toEqual({ acked: 2, retried: 0 });
  });

  it("really runs through a queue", { timeout: 40000 }, async () => {
    bindings.EVENTS = realQueue; // Miniflare's queue, which calls queue() by itself
    await order(alice);
    await vi.waitFor(async () => expect(await sql("test-a", "select 1 from public.events where org_id = $1 and published_at is not null", ["test-a"])).toHaveLength(1), { timeout: 30000, interval: 300 });
  });
});

// Once as the connector role, and once with a role that skips row-level security, so that only the
// queries' own company filter and the envelope keep the companies apart.
describe.each([["the connector role", false], ["a role that bypasses row-level security", true]])("no company hears about another, as %s", (_name, bypass) => {
  beforeEach(() => {
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
  });

  it("by webhook, by polling and by the tool", async () => {
    // One address for everybody: only the server decides who gets what.
    for (const who of [bob, carol, erin, zoeInA, zoeInE]) await subscribe(who);
    const ids = await Promise.all([bob, carol, erin, zoeInA, zoeInE].map(async (who) => (await stored(who))[0].id));
    expect(new Set(ids).size).toBe(5); // same address, but no two people or companies share an ID
    const before = await poll(carol);
    const idOf = async (who: Claims) => (await stored(who))[0].id;
    const saved = await order(alice);
    await drain();
    const got = net.events().map((p) => p.headers.get("x-mcp-subscription-id")).sort();
    expect(got).toEqual([await idOf(bob), await idOf(zoeInA)].sort()); // zoe hears it as a member of A, not of E
    expect(await recent(carol)).toEqual([]);
    expect(await recent(erin)).toEqual([]);
    expect(await poll(carol, "order.created", { cursor: before.cursor })).toMatchObject({ events: [], cursor: before.cursor, truncated: false });
    expect((await recent(bob))[0].data.order_id).toBe(saved.order_id);
  });

  it("a message that names another company's event sends nothing", async () => {
    await subscribe(carol);
    await order(alice);
    await drain();
    const [{ event_id }] = await recent(alice);
    const [mine] = await stored(carol);
    // Even with the event forced into carol's own list, it cannot be read as her company.
    await runInDurableObject(stateOf(carol), (_o, { storage: { kv } }) => kv.put(`sub:${mine.id}`, { ...mine, pending: [{ event_id, seq: 1, message_id: "msg_x" }] }));
    await deliver([{ type: "deliver", tenant: { orgId: "test-b", userId: "u-carol", requestId: "r" }, subscription_id: mine.id, event_id }]);
    expect(net.events()).toEqual([]);
  });

  it("another company's place says nothing and brings nothing", async () => {
    await order(alice);
    await order(alice);
    const theirs = (await poll(alice)).cursor;
    expect(await poll(carol, "order.created", { cursor: theirs })).toMatchObject({ events: [], truncated: true });
    expect((await poll(carol)).cursor).toBe(btoa("events:0")); // it does not show that A has two events
  });

  it("two companies with events at the same places each get their own", async () => {
    const start = btoa("events:0");
    const [a, b] = [await order(alice), await order(carol)];
    for (const [who, mine] of [[alice, a], [carol, b]] as const) {
      const { events } = await poll(who, "order.created", { cursor: start });
      expect(events.map((e: { data: { order_id: number } }) => e.data.order_id)).toEqual([mine.order_id]);
    }
  });

  it("nobody can end somebody else's subscription, not even in the same company", async () => {
    await subscribe(bob);
    for (const who of [alice, carol]) {
      expect((await rpc(who, "events/unsubscribe", { name: "order.created", delivery: { url: HOOK } })).error.code).toBe(NOT_FOUND);
    }
    expect(await stored(bob)).toHaveLength(1);
  });
});

describe("rights are read again at the moment of sending", () => {
  it("removed after the event was put on the queue: nothing is sent, and the app is told that it is over", async () => {
    await subscribe(bob);
    await order(alice);
    await deliver(sent.splice(0)); // published: bob's delivery is on the queue
    expect(sent).toHaveLength(1);
    await removeFrom("u-bob", "test-a");
    try {
      await drain();
      expect(net.events()).toEqual([]);
      expect(net.posts.at(-1)!.body).toEqual({ type: "terminated", error: { code: -32024, message: "Forbidden", data: { reason: "Access revoked" } } });
      expect(net.posts.at(-1)!.signedWith).toEqual([SECRET]);
      expect(await stored(bob)).toEqual([]);
      expect((await callModern(bob, "events/poll", { name: "order.created" })).status).toBe(403);
    } finally {
      await addTo("m2", "u-bob", "test-a");
    }
  });

  it("removed before the event: they are not even looked for, and other members still hear it", async () => {
    await subscribe(bob);
    await subscribe(zoeInA);
    await removeFrom("u-bob", "test-a");
    try {
      await order(alice);
      await drain();
      expect(net.events()).toHaveLength(1);
      expect(net.events()[0].headers.get("x-mcp-subscription-id")).toBe((await stored(zoeInA))[0].id);
    } finally {
      await addTo("m2", "u-bob", "test-a");
    }
  });

  it("an admin who becomes a member keeps hearing events, because every member may see orders", async () => {
    const role = (r: string) => env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "id" = \'m1\'').bind(r).run();
    await subscribe(alice);
    await role("member");
    try {
      await order(bob);
      await drain();
      expect(net.events()).toHaveLength(1);
    } finally {
      await role("admin");
    }
  });
});

describe("from an event to the next step", () => {
  it("a reached target leads to a report task and to the chart of that month", async () => {
    await subscribe(alice, "sales.threshold_reached");
    await setTarget(alice, 1);
    await order(alice);
    await drain();
    const { month } = net.events()[0].body.data;
    const period = { from_date: `${month}-01`, to_date: `${month}-31` };
    const tools = { extensions: { [TASKS]: {} }, elicitation: {} };
    const task = (await callModern(alice, "tools/call", { name: "generate_sales_report", arguments: period }, tools)).body.result;
    expect(task.resultType).toBe("task");
    await vi.waitFor(async () => {
      const { result } = (await callModern(alice, "tasks/get", { taskId: task.taskId }, tools)).body;
      expect(result.status).toBe("completed");
      expect(result.result.structuredContent.report.totals.revenue).toBe(await monthTotal("test-a", month));
    }, { timeout: 30000, interval: 300 });
    const chart = await callTool(alice, "get_sales_summary", { group_by: "month", ...period });
    expect(chart.structuredContent!.rows).toEqual([expect.objectContaining({ label: month })]);
  });

  it("a new order leads to the orders table of its day", async () => {
    await subscribe(bob);
    await order(alice);
    await drain();
    const { order_date, order_id } = net.events()[0].body.data;
    const table = await callTool(bob, "list_orders", { from_date: order_date, to_date: order_date });
    expect(table.structuredContent!.orders.map((o: { order_id: number }) => o.order_id)).toContain(order_id);
  });
});
