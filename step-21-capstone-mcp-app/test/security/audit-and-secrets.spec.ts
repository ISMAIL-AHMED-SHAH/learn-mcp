// The audit log, secrets and shared caches.
import { createRequestStateCodec } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { userStateOf } from "../../src/tenant";
import { LIMITS } from "../../src/user-state";
import { alice, bob, call, callModern, callOnce, callTool, carol, type Claims } from "../helpers";
import { asCompany, ownerUrl } from "../helpers.db";
import { erin, freshData, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "../tenancy/world";

const order = { order_no: 7 };
const items = [{ product: "TEA-1", quantity: 1 }];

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
    await callOnce(bob, "receive_delivery", { order_no: 5 });
    await callOnce(alice, "approve_purchase_order", { ...order, confirmation_token: "nonsense" });
    await callTool(alice, "approve_purchase_order", order);
    await callOnce(alice, "approve_purchase_order", { order_no: 999 });
    const calls = await logOf(alice);
    expect(calls.map((c) => `${c.user} ${c.action} ${c.outcome}`)).toEqual([
      "Alice approve_purchase_order error", "Alice approve_purchase_order ok", "Alice approve_purchase_order asked", "Alice approve_purchase_order not_confirmed",
      "Bob receive_delivery asked", "Bob remove_member forbidden",
    ]);
    expect(calls[0].at).toMatch(/^20\d\d-\d\d-\d\dT[\d:]+Z$/);
    expect((await logOf(alice, { outcome: "forbidden" })).map((c) => c.user)).toEqual(["Bob"]);
  });

  it("records a call that was refused because the app lacks the scope, but not a flood of them", async () => {
    const readOnly = { ...alice, scope: "stock:read" };
    for (const name of ["list_company_members", "approve_purchase_order"]) expect((await call(readOnly, "tools/call", { name, arguments: {} })).status).toBe(403);
    expect((await logOf(alice)).map((c) => `${c.action} ${c.outcome}`)).toEqual(["approve_purchase_order forbidden", "list_company_members forbidden"]);
    const state = userStateOf(env, { orgId: alice.org_id, userId: alice.sub });
    for (let i = 0; i < LIMITS.reads; i++) await state.countCall("reads");
    expect((await call(readOnly, "tools/call", { name: "approve_purchase_order", arguments: {} })).status).toBe(403);
    const [{ n }] = await asCompany(world.shared.query, "test-a", "select count(*)::int as n from public.audit_log where org_id = 'test-a' and outcome = 'forbidden'");
    expect(n).toBe(2);
  });

  it("holds no argument, no result and no address", async () => {
    await callTool(alice, "approve_purchase_order", order);
    await callTool(alice, "invite_member", { email: "new.person@example.com" });
    const rows = await asCompany(world.shared.query, "test-a", "select * from public.audit_log where org_id = 'test-a'");
    expect(rows).toHaveLength(4);
    expect(Object.keys(rows[0]).sort()).toEqual(["action", "at", "duration_ms", "id", "org_id", "outcome", "request_id", "user_id"]);
    expect(JSON.stringify(rows)).not.toMatch(/@|Punjab|RICE|accept-invitation/);
  });

  // The second time as a role that skips row-level security, so that only the query keeps the companies apart.
  it.each([["the connector role", false], ["a role that bypasses row-level security", true]])("only admins read it, and only their own company's, as %s", async (_name, bypass) => {
    const settings = env as unknown as { DEV_DATABASE_URL: string };
    const connectorUrl = settings.DEV_DATABASE_URL;
    if (bypass) settings.DEV_DATABASE_URL = ownerUrl();
    try {
      await callOnce(alice, "view_draft");
      await callOnce(erin, "view_draft");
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
    const results = await Promise.all(Array.from({ length: 25 }, () => callOnce(bob, "add_to_draft", { items })));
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
      answers.push(await callTool(alice, "approve_purchase_order", order));
      answers.push(await callOnce(alice, "approve_purchase_order", { ...order, confirmation_token: "nonsense" }));
      answers.push(await callOnce(alice, "remove_member", { email: "nobody@example.com" }));
      answers.push(await call(alice, "tools/call", { name: "no_such_tool", arguments: {} }));
      await world.shared.query("revoke select on public.products from stockroom_app");
      answers.push(await callOnce(alice, "show_stock").catch(String));
      await world.shared.query("grant select on public.products to stockroom_app");
      const e = env as unknown as Record<string, string>;
      const password = new URL(e.DEV_DATABASE_URL).password;
      const logs = JSON.stringify(levels.map((l) => l.mock.calls));
      expect(logs).toContain("tool_call"); // the spies did see something
      for (const secret of [e.BETTER_AUTH_SECRET, e.CONFIRM_SECRET, password, e.DEV_DATABASE_URL]) {
        expect(secret.length).toBeGreaterThan(8);
        expect(logs + JSON.stringify(answers)).not.toContain(secret);
      }
      expect(logs).not.toMatch(/@example\.com|Punjab|RICE|select |insert into/i);
      expect(JSON.stringify(answers)).not.toMatch(/permission denied|public\.products/);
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
    for (const [method, params] of [["tools/list", {}], ["skills/list", {}], ["resources/list", {}], ["skills/get", { uri: "skill://weekly-reorder-review/SKILL.md" }]] as const) {
      const { result } = (await callModern(alice, method, params)).body;
      expect(result.cacheScope ?? "private", method).toBe("private");
    }
  });
});
