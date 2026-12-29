// What the logs and traces say, and what they must never say.
import { tracing } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorType } from "../src/trace";
import { alice, call, callOnce, callTool } from "./helpers";
import { connectorUrl, settings, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "./tenancy/world";

let world: World;
let lines: string[] = [];
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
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
    await callOnce(alice, "show_stock", { limit: 1 });
    const [line, ...more] = logged("tool_call");
    expect(more).toEqual([]);
    expect(line).toEqual({
      org: "test-a", event: "tool_call", user: "u-alice", action: "show_stock", outcome: "ok",
      ms: expect.any(Number), requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it("names the type of a problem that the tool explained", async () => {
    await callOnce(alice, "show_purchase_order", { order_no: 999 });
    expect(logged("tool_call")).toMatchObject([{ action: "show_purchase_order", outcome: "error", error: "tool_error" }]);
  });

  it("is written for input that does not fit the schema too, without the input", async () => {
    await call(alice, "tools/call", { name: "show_stock", arguments: { show: "secret-weather" } });
    expect(logged("tool_call")).toMatchObject([{ action: "show_stock", outcome: "error", error: "invalid_input" }]);
    expect(lines.join("\n")).not.toContain("secret-weather");
  });

  it("names the database's error code when the database fails, and nothing else about it", async () => {
    const wrong = new URL(connectorUrl);
    wrong.password = "wrong-password-in-a-test";
    settings.DEV_DATABASE_URL = wrong.toString();
    const answer = await call(alice, "tools/call", { name: "show_stock", arguments: {} });
    expect(JSON.stringify(answer.body)).toContain("Nothing was changed. Try again.");
    expect(logged("database_error")).toContainEqual({ org: "test-a", event: "database_error", code: "28P01" });
    expect(logged("tool_call")).toMatchObject([{ action: "show_stock", outcome: "error", error: "database_28P01" }]);
    expect(logged("audit_not_saved")).toHaveLength(1);
    expect(lines.join("\n") + JSON.stringify(answer.body)).not.toContain("wrong-password-in-a-test");
  });

  it("holds no product, supplier, quantity or note of what it was about", async () => {
    await callTool(alice, "save_supplier", { name: "Zebra Foods", delivery_days: 3, note: "secret-note" });
    expect((await callTool(alice, "receive_delivery", { order_no: 5 })).isError).toBeFalsy();
    expect(logged("tool_call").map((l) => l.outcome)).toEqual(["ok", "asked", "ok"]);
    expect(lines.join("\n")).not.toMatch(/zebra|secret-note|lucky|oil-5|171600/i);
  });
});

describe("the trace", () => {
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
    await callOnce(alice, "show_stock", { search: "basmati", limit: 1 });
    const { requestId } = logged("tool_call")[0];
    expect(spans.find((s) => s.name === "tool show_stock")!.facts).toEqual({ org: "test-a", user: "u-alice", "request.id": requestId, outcome: "ok", "error.type": undefined });
    const ours = spans.map((s) => s.name).filter((name) => /^(db|tool) /.test(name)); // the runtime adds its own, for D1
    expect(new Set(ours)).toEqual(new Set(["db transaction", "db connect", "db begin", "db select", "db commit", "tool show_stock", "db with", "db insert"]));
    // The runtime's own D1 span shows the text of the sign-in query, with ?1 where a value goes. Ours show no SQL.
    expect(JSON.stringify(spans)).not.toMatch(/basmati/i);
    expect(JSON.stringify(spans.filter((s) => /^(db|tool) /.test(s.name)))).not.toMatch(/where|public\./i);
  });
});

it("the type of an error never contains its message", () => {
  expect(errorType(new TypeError("customer Ayesha"))).toBe("TypeError");
  for (const odd of ["text", null, undefined, 5]) expect(errorType(odd)).toBe("unknown");
});
