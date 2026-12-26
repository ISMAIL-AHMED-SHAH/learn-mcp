// What the logs and traces say, and what they must never say.
import { env, tracing } from "cloudflare:workers";
import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { ImportMessage } from "../src/import-messages";
import { namesOf } from "../src/environments";
import { parseEnvelope } from "../src/tenant";
import { errorType, parseOrigin } from "../src/trace";
import { alice, call, callOnce, callTool } from "./helpers";
import { connectorUrl, freshData, settings, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "./tenancy/world";

const { importQueue: IMPORT_QUEUE } = namesOf("development");

let world: World;
let lines: string[] = [];
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
  await freshData(world);
});
beforeEach(() => {
  lines = [];
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...said) => void lines.push(said.map(String).join(" ")));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  settings.DEV_DATABASE_URL = connectorUrl;
});
afterAll(() => teardownTenancyData(world));

type Line = Record<string, unknown>;
const logged = (event: string) => lines.map((l): Line => JSON.parse(l)).filter((l) => l.event === event);

describe("the line of a tool call", () => {
  it("says who, what, how it ended and how long it took", async () => {
    await callOnce(alice, "list_orders", { limit: 1 });
    const [line, ...more] = logged("tool_call");
    expect(more).toEqual([]);
    expect(line).toEqual({
      org: "test-a", event: "tool_call", user: "u-alice", action: "list_orders", outcome: "ok",
      ms: expect.any(Number), requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it("names the type of a problem that the tool explained", async () => {
    await callOnce(alice, "create_order", { customer_email: "nobody@example.com", items: [{ product: "Stapler", quantity: 1 }] });
    expect(logged("tool_call")).toMatchObject([{ action: "create_order", outcome: "error", error: "tool_error" }]);
  });

  it("is written for input that does not fit the schema too, without the input", async () => {
    await call(alice, "tools/call", { name: "get_sales_summary", arguments: { group_by: "secret-weather" } });
    expect(logged("tool_call")).toMatchObject([{ action: "get_sales_summary", outcome: "error", error: "invalid_input" }]);
    expect(lines.join("\n")).not.toContain("secret-weather");
  });

  it("names the database's error code when the database fails, and nothing else about it", async () => {
    const wrong = new URL(connectorUrl);
    wrong.password = "wrong-password-in-a-test";
    // The database "breaks" after the company was found, so that the tool itself runs into it.
    vi.spyOn(console, "log").mockImplementation((line) => {
      lines.push(String(line));
      if (JSON.parse(String(line)).event === "tenant") settings.DEV_DATABASE_URL = wrong.toString();
    });
    await call(alice, "tools/call", { name: "list_orders", arguments: {} });
    expect(logged("database_error")).toContainEqual({ org: "test-a", event: "database_error", code: "28P01" });
    expect(logged("tool_call")).toMatchObject([{ action: "list_orders", outcome: "error", error: "database_28P01" }]);
    expect(logged("audit_not_saved")).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("wrong-password-in-a-test");
  });

  it("is missing when the database is away before the tool starts: then only database_error is there", async () => {
    const wrong = new URL(connectorUrl);
    wrong.password = "wrong-password-in-a-test";
    settings.DEV_DATABASE_URL = wrong.toString();
    const { status } = await call(alice, "tools/call", { name: "list_orders", arguments: {} });
    expect(status).toBe(503);
    expect(logged("database_error")).toHaveLength(1);
    expect(logged("tool_call")).toEqual([]);
  });

  it("holds no name, email, product or amount of the order it was about", async () => {
    const saved = await callTool(alice, "create_order", { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 987 }] });
    expect(saved.isError).toBeFalsy();
    expect(logged("tool_call").map((l) => l.outcome)).toEqual(["asked", "ok"]);
    expect(lines.join("\n")).not.toMatch(/ayesha|stapler|987/i);
  });
});

describe("one request, followed into the background", () => {
  it("the tool, the message and the consumer share one request ID, and the message says which trace it came from", async () => {
    const sent: ImportMessage[] = [];
    const bindings = env as unknown as { ORDER_IMPORTS: Queue };
    const real = bindings.ORDER_IMPORTS;
    // Tests are not traced, so there is no real span to point at.
    const here = { traceId: "a".repeat(32), spanId: "b".repeat(16) };
    vi.spyOn(tracing, "getActiveSpan").mockReturnValue({ spanContext: () => here } as unknown as Span);
    bindings.ORDER_IMPORTS = {
      sendBatch: async (messages: Iterable<{ body: ImportMessage }>) => { for (const m of messages) sent.push(structuredClone(m.body)); },
    } as unknown as Queue;
    try {
      await callTool(alice, "bulk_import_orders", { csv: "customer_email,order_date,product,quantity\nayesha.khan@example.com,2025-01-05,Stapler,1" });
    } finally {
      bindings.ORDER_IMPORTS = real;
    }
    const { requestId, outcome } = logged("tool_call").at(-1)!;
    expect(outcome).toBe("ok");
    expect(parseEnvelope(sent[0].tenant)).toMatchObject({ requestId, trace: here });

    const batch = createMessageBatch(IMPORT_QUEUE, [{ id: "m1", timestamp: new Date(), attempts: 1, body: sent[0] }]);
    await worker.queue(batch, env);
    expect((await getQueueResult(batch, createExecutionContext())).explicitAcks).toEqual(["m1"]);
    expect(logged("import_message")).toMatchObject([{ org: "test-a", requestId, outcome: "saved", done: 1 }]);
  });

  it("the spans of a call are the tool, its transactions and their statements, and they hold no SQL and no input", async () => {
    const spans: { name: string; facts: Record<string, unknown> }[] = [];
    const real = tracing.enterSpan.bind(tracing) as (name: string, work: (span: Span) => unknown) => unknown;
    vi.spyOn(tracing, "enterSpan").mockImplementation(((name: string, work: (span: Span) => unknown) =>
      real(name, (span) => {
        const entry = { name, facts: {} as Record<string, unknown> };
        spans.push(entry);
        const set = span.setAttributes.bind(span);
        span.setAttributes = (facts) => (Object.assign(entry.facts, facts), set(facts));
        return work(span);
      })) as typeof tracing.enterSpan);
    await callOnce(alice, "list_orders", { customer: "ayesha", limit: 1 });
    const { requestId } = logged("tool_call")[0];
    expect(spans.find((s) => s.name === "tool list_orders")!.facts).toEqual({ org: "test-a", user: "u-alice", "request.id": requestId, outcome: "ok", "error.type": undefined });
    const ours = spans.map((s) => s.name).filter((name) => /^(db|tool) /.test(name)); // the runtime adds its own, for D1
    expect(new Set(ours)).toEqual(new Set(["db transaction", "db connect", "db begin", "db select", "db commit", "tool list_orders", "db insert"]));
    // The runtime's own D1 span shows the text of the sign-in query, with ?1 where a value goes. Ours show no SQL.
    expect(JSON.stringify(spans)).not.toMatch(/ayesha/i);
    expect(JSON.stringify(spans.filter((s) => /^(db|tool) /.test(s.name)))).not.toMatch(/where|public\./i);
  });

  it("a damaged trace is left out, and the work still counts", () => {
    const who = { orgId: "test-a", userId: "u-alice", requestId: "r1" };
    const good = { traceId: "a".repeat(32), spanId: "b".repeat(16) };
    expect(parseEnvelope({ ...who, trace: good })).toEqual({ ...who, trace: good });
    for (const bad of [null, "x", {}, { ...good, traceId: "<script>" }, { traceId: "0".repeat(32), spanId: "0".repeat(16) }]) {
      expect(parseEnvelope({ ...who, trace: bad })).toEqual(who);
    }
    expect(parseOrigin(undefined)).toBeUndefined();
  });
});

it("the type of an error never contains its message", () => {
  expect(errorType(new TypeError("customer Ayesha"))).toBe("TypeError");
  for (const odd of ["text", null, undefined, 5]) expect(errorType(odd)).toBe("unknown");
});
