// The server the way an app uses it: the SDK's own client, over HTTP, with real signed tokens, through the whole
// Worker. alice is the admin of company A, bob a member of company A, carol the admin of company B. The other
// tests call one part at a time. These catch what sits between the parts: sign-in, routing, headers, schemas.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { env, exports } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../../src/auth";
import { ALL_SCOPES, TOOL_RULES } from "../../src/tool-rules";
import { alice, bob, carol, tokenIn, type ToolResult } from "../helpers";
import { freshData, setupTenancyAuth, setupTenancyData, TAG, teardownTenancyData, type World } from "../tenancy/world";

type Person = { sub: string; org_id: string; azp: string };

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
  await freshData(world);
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

  it("saves an order in two calls, and finds it again", async () => {
    const { call } = await connect(bob);
    const order = { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 3 }] };
    const asked = await call("create_order", order);
    expect(asked.isError).toBe(true);
    const saved = await call("create_order", { ...order, confirmation_token: tokenIn(asked) });
    const { order_id, order_date } = saved.structuredContent!.order;
    const list = await call("list_orders", { from_date: order_date, to_date: order_date });
    expect(list.structuredContent!.orders.map((o: { order_id: number }) => o.order_id)).toContain(order_id);
  });
});

describe("two users", () => {
  it("of two companies: each sees only their own customers", async () => {
    const [a, b] = [await connect(alice), await connect(carol)];
    const seen = async (c: typeof a) => JSON.stringify((await c.call("answer_business_question", { question: "revenue_by_city" })).structuredContent);
    const [forAlice, forCarol] = [await seen(a), await seen(b)];
    expect(forAlice).toContain(TAG["test-a"]);
    expect(forAlice).not.toContain(TAG["test-b"]);
    expect(forCarol).toContain(TAG["test-b"]);
    expect(forCarol).not.toContain(TAG["test-a"]);
  });

  it("of two companies: a new order of one never reaches the other", async () => {
    const [a, b] = [await connect(alice), await connect(carol)];
    const total = async (c: typeof a) => (await c.call("get_sales_summary", { group_by: "month" })).structuredContent!.totals;
    const [aliceBefore, carolBefore] = [await total(a), await total(b)];
    const order = { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 7 }] };
    const asked = await a.call("create_order", order);
    // carol cannot use alice's confirmation either.
    expect((await b.call("create_order", { ...order, confirmation_token: tokenIn(asked) })).isError).toBe(true);
    expect((await a.call("create_order", { ...order, confirmation_token: tokenIn(asked) })).isError).toBeFalsy();
    expect((await total(a)).units).toBe(aliceBefore.units + 7);
    expect(await total(b)).toEqual(carolBefore);
  });

  it("of one company: they share the orders, and not the draft", async () => {
    const [a, b] = [await connect(alice), await connect(bob)];
    await a.call("add_to_draft", { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 5 }] });
    expect((await a.call("view_draft")).content[0].text).toContain("Stapler");
    expect((await b.call("view_draft")).content[0].text).not.toContain("Stapler");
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
  const { call } = await connect(alice, ["sales:read"]);
  expect((await call("list_orders", { limit: 1 })).isError).toBeFalsy();
  await expect(call("clear_draft")).rejects.toThrow();
});
