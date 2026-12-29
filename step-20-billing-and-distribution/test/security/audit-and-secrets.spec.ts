// The audit log, secrets, shared caches, and work without a person behind it.
import { createRequestStateCodec } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SWEEPER } from "../../src/event-delivery";
import { consumeQueue } from "../../src/import-consumer";
import { namesOf } from "../../src/environments";
import { userStateOf } from "../../src/tenant";
import { LIMITS } from "../../src/user-state";
import { alice, bob, call, callModern, callOnce, callTool, carol, type Claims } from "../helpers";
import { asCompany, ownerUrl } from "../helpers.db";
import { erin, freshData, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "../tenancy/world";

const { importQueue: IMPORT_QUEUE } = namesOf("development");

const email = "ayesha.khan@example.com";
const order = { customer_email: email, items: [{ product: "Stapler", quantity: 1 }] };

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));
beforeEach(() => freshData(world));

const logOf = async (who: Claims, args: Record<string, unknown> = {}) =>
  (await callOnce(who, "list_audit_log", args)).structuredContent!.calls as { user: string; action: string; outcome: string; at: string }[];

describe("the audit log", () => {
  it("records who called what and how it ended, newest first", async () => {
    await callOnce(bob, "remove_member", { email: "u-alice@example.com" });
    await callOnce(bob, "create_order", order);
    await callTool(alice, "create_order", order);
    await callOnce(alice, "create_order", { ...order, confirmation_token: "nonsense" });
    await callOnce(alice, "create_order", { ...order, customer_email: "nobody@example.com" });
    const calls = await logOf(alice);
    expect(calls.map((c) => `${c.user} ${c.action} ${c.outcome}`)).toEqual([
      "Alice create_order error", "Alice create_order not_confirmed", "Alice create_order ok", "Alice create_order asked",
      "Bob create_order asked", "Bob remove_member forbidden",
    ]);
    expect(calls[0].at).toMatch(/^20\d\d-\d\d-\d\dT[\d:]+Z$/);
    expect((await logOf(alice, { outcome: "forbidden" })).map((c) => c.user)).toEqual(["Bob"]);
  });

  it("records a call that was refused because the app lacks the scope, but not a flood of them", async () => {
    const readOnly = { ...alice, scope: "sales:read" };
    for (const name of ["list_company_members", "create_order"]) expect((await call(readOnly, "tools/call", { name, arguments: {} })).status).toBe(403);
    expect((await logOf(alice)).map((c) => `${c.action} ${c.outcome}`)).toEqual(["create_order forbidden", "list_company_members forbidden"]);
    const state = userStateOf(env, { orgId: alice.org_id, userId: alice.sub });
    for (let i = 0; i < LIMITS.reads; i++) await state.countCall("reads");
    expect((await call(readOnly, "tools/call", { name: "create_order", arguments: {} })).status).toBe(403);
    const [{ n }] = await asCompany(world.shared.query, "test-a", "select count(*)::int as n from public.audit_log where org_id = 'test-a' and outcome = 'forbidden'");
    expect(n).toBe(2);
  });

  it("holds no argument, no result and no address", async () => {
    await callTool(alice, "create_order", order);
    await callTool(alice, "invite_member", { email: "new.person@example.com" });
    const rows = await asCompany(world.shared.query, "test-a", "select * from public.audit_log where org_id = 'test-a'");
    expect(rows).toHaveLength(4);
    expect(Object.keys(rows[0]).sort()).toEqual(["action", "at", "duration_ms", "id", "org_id", "outcome", "request_id", "user_id"]);
    expect(JSON.stringify(rows)).not.toMatch(/@|Ayesha|Stapler|accept-invitation/);
  });

  // The second time as a role that skips row-level security, so that only the query keeps the companies apart.
  it.each([["the connector role", false], ["a role that bypasses row-level security", true]])("only admins read it, and only their own company's, as %s", async (_name, bypass) => {
    const settings = env as unknown as { DEV_DATABASE_URL: string };
    const connectorUrl = settings.DEV_DATABASE_URL;
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    try {
      await callOnce(alice, "view_draft");
      await callOnce(erin, "view_draft"); // in the other database
      expect((await callOnce(bob, "list_audit_log")).content[0].text).toMatch(/^403/);
      expect((await logOf(carol)).map((c) => c.user)).toEqual([]);
      expect((await logOf(erin)).map((c) => c.user)).toEqual(["Erin"]);
    } finally {
      settings.DEV_DATABASE_URL = connectorUrl;
    }
  });

  it("cannot be changed or emptied by the server's own database role", async () => {
    await callOnce(alice, "view_draft");
    const asServer = (sql: string) => asCompany(world.app.query, "test-a", sql);
    await expect(asServer("update public.audit_log set outcome = 'ok'")).rejects.toThrow(/permission denied/);
    await expect(asServer("delete from public.audit_log")).rejects.toThrow(/permission denied/);
    await expect(asServer("insert into public.audit_log (org_id, user_id, action, outcome, duration_ms, request_id) values ('test-b', 'x', 'x', 'ok', 1, gen_random_uuid())")).rejects.toThrow(/row-level security/);
  });

  it("a flood over the limit writes no rows, and a failed log does not lose the answer", async () => {
    const results = await Promise.all(Array.from({ length: 25 }, () => callOnce(bob, "add_to_draft", { items: order.items })));
    expect(results.filter((r) => r.isError)).toHaveLength(5);
    expect(await logOf(alice, { limit: 100 })).toHaveLength(20);
    await world.shared.query("revoke insert on public.audit_log from stockroom_app");
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await callOnce(alice, "view_draft")).isError).toBeFalsy();
      expect(JSON.stringify(said.mock.calls)).toContain("audit_not_saved");
    } finally {
      said.mockRestore();
      await world.shared.query("grant insert on public.audit_log to stockroom_app");
    }
  });
});

describe("secrets", () => {
  it("no secret and no personal data in a log line, an error or an answer, also when things go wrong", async () => {
    const levels = (["log", "warn", "error", "info", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const answers: unknown[] = [];
    try {
      answers.push(await callTool(alice, "create_order", order));
      answers.push(await callOnce(alice, "create_order", { ...order, confirmation_token: "nonsense" }));
      answers.push(await callOnce(alice, "remove_member", { email: "nobody@example.com" }));
      answers.push(await call(alice, "tools/call", { name: "no_such_tool", arguments: {} }));
      await world.shared.query("revoke select on public.customers from stockroom_app");
      answers.push(await callOnce(alice, "list_orders").catch(String));
      await world.shared.query("grant select on public.customers to stockroom_app");
      const e = env as unknown as Record<string, string>;
      const password = new URL(e.DEV_DATABASE_URL).password;
      const logs = JSON.stringify(levels.map((l) => l.mock.calls));
      expect(logs).toContain("tool_call"); // the spies did see something
      for (const secret of [e.BETTER_AUTH_SECRET, e.CONFIRM_SECRET, password, e.DEV_DATABASE_URL]) {
        expect(secret.length).toBeGreaterThan(8);
        expect(logs + JSON.stringify(answers)).not.toContain(secret);
      }
      expect(logs).not.toMatch(/@example\.com|Ayesha|Stapler|select |insert into/i);
      expect(JSON.stringify(answers)).not.toMatch(/permission denied|public\.customers/);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("a confirmation key that is missing or short stops the tool instead of signing badly", () => {
    for (const key of ["", "short"]) expect(() => createRequestStateCodec({ key })).toThrow(/32/);
  });
});

describe("shared caches", () => {
  it("every answer that depends on the caller is private", async () => {
    for (const [method, params] of [["tools/list", {}], ["skills/list", {}], ["resources/list", {}], ["skills/get", { uri: "skill://monthly-sales-review/SKILL.md" }]] as const) {
      const { result } = (await callModern(alice, method, params)).body;
      expect(result.cacheScope ?? "private", method).toBe("private");
    }
  });
});

describe("work without a person", () => {
  it("the clock's own name has no rights: an import in its name is refused", async () => {
    const importId = crypto.randomUUID();
    await asCompany(world.shared.query, "test-a", "insert into public.imports (org_id, id, created_by, file_hash) values ('test-a', $1, $2, 'x')", [importId, SWEEPER]);
    await asCompany(world.shared.query, "test-a", "insert into public.import_rows (org_id, import_id, row_number) values ('test-a', $1, 2)", [importId]);
    const body = {
      tenant: { orgId: "test-a", userId: SWEEPER, requestId: "r" }, import_id: importId, columns: ["customer_email", "order_date", "product", "quantity"],
      rows: [{ row: 2, cells: [email, "2025-01-01", "Stapler", "1"] }],
    };
    const acked: string[] = [];
    await consumeQueue({ queue: IMPORT_QUEUE, messages: [{ id: "m", attempts: 1, body, ack: () => acked.push("m"), retry() {} }] } as unknown as MessageBatch,
      env as unknown as Parameters<typeof consumeQueue>[1]);
    expect(acked).toEqual(["m"]);
    const [row] = await asCompany(world.shared.query, "test-a", "select refused_reason from public.imports where org_id = 'test-a'");
    expect(row.refused_reason).toContain("no longer a member");
    expect((await asCompany(world.shared.query, "test-a", "select count(*)::int as n from public.orders where org_id = 'test-a'"))[0].n).toBe(250);
  });

  it("and it cannot sign in: it is no member of any company", async () => {
    for (const org_id of ["test-a", "test-b", "test-e"]) expect((await call({ sub: SWEEPER, org_id, azp: "x" }, "tools/list", {})).status).toBe(403);
  });
});
