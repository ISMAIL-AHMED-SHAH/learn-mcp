// The server the way an app uses it: the SDK's own client, over HTTP, with real signed tokens, through the whole
// Worker. alice is the admin of company A, bob a member of company A, carol the admin of company B. The other
// tests call one part at a time. These catch what sits between the parts: sign-in, routing, headers, schemas.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { env, exports } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../../src/auth";
import { ALL_SCOPES, TOOL_RULES } from "../../src/tool-rules";
import { alice, bob, carol, tokenIn, type ToolResult } from "../helpers";
import { setupTenancyAuth, setupTenancyData, TAG, teardownTenancyData, type World } from "../tenancy/world";

type Person = { sub: string; org_id: string; azp: string };

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));

async function tokenFor(person: Person, scopes: string[] = ALL_SCOPES): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const api = createAuth(env, env.AUTH_DB).api as unknown as { signJWT(a: { body: { payload: unknown } }): Promise<{ token: string }> };
  const payload = {
    ...person, iss: `${env.BETTER_AUTH_URL}/api/auth`, aud: `${env.BETTER_AUTH_URL}/mcp`,
    scope: scopes.join(" "), iat: now - 60, exp: now + 600,
  };
  return (await api.signJWT({ body: { payload } })).token;
}

async function connect(person: Person, scopes?: string[]) {
  const token = await tokenFor(person, scopes);
  const client = new Client({ name: "integration-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${env.BETTER_AUTH_URL}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: (url, init) => {
        const request = new Request(url, init);
        request.headers.set("host", new URL(env.BETTER_AUTH_URL).host);
        return exports.default.fetch(request);
      },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as unknown as ToolResult;
  return { client, call };
}

describe("one user", () => {
  it("connects, sees every tool, and none of them asks who the caller is", async () => {
    const { client } = await connect(alice);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(TOOL_RULES).sort());
    for (const tool of tools) {
      expect(tool.description, tool.name).toBeTruthy();
      // Rule 6 of ARCHITECTURE.md: the company and the user come from the token.
      expect(JSON.stringify(tool.inputSchema), tool.name).not.toMatch(/"(org|user|tenant|company)_?id"/i);
    }
  });

  it("can open the screen that each tool names", async () => {
    const { client } = await connect(alice);
    const { tools } = await client.listTools();
    const screens = new Set(tools.map((t) => (t._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri).filter((uri) => uri !== undefined));
    expect(screens.size).toBe(4);
    for (const uri of screens) {
      const [page] = (await client.readResource({ uri })).contents;
      expect("text" in page && page.text, uri).toContain("<html");
    }
  });

  it("builds a draft, saves it as an order in two calls, and finds it again", async () => {
    const { call } = await connect(bob);
    await call("add_to_draft", { items: [{ product: "MILK-1", quantity: 30 }] });
    const asked = await call("submit_draft");
    expect(asked.isError).toBe(true);
    const saved = await call("submit_draft", { confirmation_token: tokenIn(asked) });
    const { order_no } = saved.structuredContent!;
    const list = await call("list_purchase_orders", { status: "approved" });
    expect(list.structuredContent!.orders.map((o: { order_no: number }) => o.order_no)).toContain(order_no);
  });
});

describe("two users", () => {
  it("of two companies: each sees only their own products", async () => {
    const [a, b] = [await connect(alice), await connect(carol)];
    const seen = async (c: typeof a) => JSON.stringify((await c.call("show_stock", { limit: 50 })).structuredContent);
    const [forAlice, forCarol] = [await seen(a), await seen(b)];
    expect(forAlice).toContain(TAG["test-a"]);
    expect(forAlice).not.toContain(TAG["test-b"]);
    expect(forCarol).toContain(TAG["test-b"]);
    expect(forCarol).not.toContain(TAG["test-a"]);
  });

  it("of two companies: a sale of one never reaches the other, although both sell TAPE-48", async () => {
    const [a, b] = [await connect(alice), await connect(carol)];
    const tape = async (c: typeof a) => (await c.call("show_stock", { search: "TAPE-48" })).structuredContent!.products[0].in_stock;
    const [aliceBefore, carolBefore] = [await tape(a), await tape(b)];
    expect((await a.call("record_stock_movement", { product: "TAPE-48", reason: "sold", quantity: 3 })).isError).toBeFalsy();
    expect([await tape(a), await tape(b)]).toEqual([aliceBefore - 3, carolBefore]);
    // carol cannot use alice's confirmation either.
    const asked = await a.call("receive_delivery", { order_no: 5 });
    expect((await b.call("receive_delivery", { order_no: 2, confirmation_token: tokenIn(asked) })).isError).toBe(true);
    expect((await a.call("receive_delivery", { order_no: 5, confirmation_token: tokenIn(asked) })).isError).toBeFalsy();
  });

  it("of one company: they share the orders, and not the draft", async () => {
    const [a, b] = [await connect(alice), await connect(bob)];
    await a.call("add_to_draft", { items: [{ product: "TEA-1", quantity: 5 }] });
    expect((await a.call("view_draft")).content[0].text).toContain("TEA-1");
    expect((await b.call("view_draft")).content[0].text).not.toContain("TEA-1");
    expect((await b.call("show_purchase_order", { order_no: 7 })).structuredContent!.total).toBe((await a.call("show_purchase_order", { order_no: 7 })).structuredContent!.total);
  });

  it("of one company: only the admin sees the members, even when both apps have the permission", async () => {
    const [a, b] = [await connect(alice), await connect(bob)];
    expect((await a.call("list_company_members")).structuredContent!.count).toBeGreaterThan(1);
    const refused = await b.call("list_company_members");
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain("403");
  });
});

it("an app that may only read cannot save", async () => {
  const { call } = await connect(alice, ["stock:read"]);
  expect((await call("show_stock", { limit: 1 })).isError).toBeFalsy();
  await expect(call("clear_draft")).rejects.toThrow();
});
