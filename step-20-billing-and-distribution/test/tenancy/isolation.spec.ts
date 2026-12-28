// Cross-tenant isolation: act as one company and try to reach another one, through every
// door: the tools, raw SQL, tool arguments, resources, prompts and tokens.
// The shared company (A) and the dedicated company (E) live in DIFFERENT databases.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runnerFor } from "../../src/router";
import { call, callTool } from "../helpers";
import { ownerUrl } from "../helpers.db";
import { runToolMatrix } from "../matrix";
import {
  A, alice, bob, citiesSeenBy, connectorUrl, E, erin, freshData, setupTenancyAuth, setupTenancyData, settings, TAG,
  teardownTenancyData, zoeInA, zoeInE, type World,
} from "./world";

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));

describe("data matrix across databases", () => {
  // The matrix records everything one company can read, changes the OTHER company's data
  // heavily (names, prices, quantities, new rows) and checks the first company's answers
  // did not move. "Writing" is tried too: the other company's names are "not found".
  it("shared company A against the dedicated company E (connector role)", { timeout: 300000 }, async () => {
    settings.DEV_DATABASE_URL = connectorUrl;
    await freshData(world);
    await runToolMatrix(world.dedicated.query, { actor: alice, victim: E });
  });

  it("dedicated company E against the shared company A (connector role)", { timeout: 300000 }, async () => {
    settings.DEV_DATABASE_URL = connectorUrl;
    await freshData(world);
    await runToolMatrix(world.shared.query, { actor: erin, victim: A });
  });

  // THE QUERY CHECK, across databases: a role that skips row-level security, so only each
  // query's own "where org_id = $1" keeps the companies apart. A forgotten filter fails here.
  it("the same two runs with row-level security bypassed (the queries alone)", { timeout: 300000 }, async () => {
    const [me] = await world.shared.query("select rolbypassrls or rolsuper as bypass from pg_roles where rolname = current_user");
    expect(me.bypass, "the query check needs an owner that bypasses row-level security (Neon's owner does)").toBe(true);
    settings.DEV_DATABASE_URL = ownerUrl();
    try {
      await freshData(world);
      await runToolMatrix(world.dedicated.query, { actor: alice, victim: E });
      await freshData(world);
      await runToolMatrix(world.shared.query, { actor: erin, victim: A });
    } finally {
      settings.DEV_DATABASE_URL = connectorUrl;
    }
  });
});

describe("a tool with its WHERE clause removed", () => {
  const tables = ["customers", "categories", "products", "orders", "order_items", "company_settings", "company_playbooks"];
  const routes = {
    [A]: { tier: "shared", binding: "HYPERDRIVE" },
    [E]: { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE" },
  } as const;

  it("still returns only the signed-in company's rows (row-level security is the second lock)", async () => {
    for (const org of [A, E]) {
      for (const t of tables) {
        const rows = await runnerFor(env, org, routes[org])((q) => q(`select distinct org_id from public.${t}`));
        for (const r of rows) expect(r.org_id, `${org} ${t}`).toBe(org);
      }
    }
  });
});

describe("the doors a tool could be tricked through", () => {
  beforeAll(async () => {
    settings.DEV_DATABASE_URL = connectorUrl;
    await freshData(world); // the matrix above left poisoned data behind
  });
  const FORBIDDEN_NAMES = ["org", "orgid", "organization", "organizationid", "company", "companyid", "tenant", "tenantid", "user", "userid", "account", "accountid"];
  const names = (schema: unknown, out: string[] = []): string[] => {
    if (Array.isArray(schema)) schema.forEach((s) => names(s, out));
    else if (schema && typeof schema === "object") {
      for (const [k, v] of Object.entries(schema)) {
        if (k === "properties" && v && typeof v === "object") out.push(...Object.keys(v));
        names(v, out);
      }
    }
    return out;
  };

  it("no tool accepts a company or a user id as input", async () => {
    const { body } = await call(alice, "tools/list", {});
    const tools = body.result.tools as { name: string; inputSchema: unknown }[];
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["list_orders", "get_company_settings", "update_company_settings", "invite_member", "remove_member", "list_my_companies", "update_company_playbook", "add_to_draft", "submit_draft"]),
    );
    for (const tool of tools) {
      for (const name of names(tool.inputSchema)) {
        expect(FORBIDDEN_NAMES, `${tool.name}.${name}`).not.toContain(name.toLowerCase().replace(/[_-]/g, ""));
      }
    }
    expect(tools.map((t) => t.name)).not.toContain("switch_company"); // switching = connecting again
  });

  it("company ids smuggled into tool arguments change nothing", async () => {
    const own = await callTool(alice, "list_orders", { limit: 50 });
    const smuggled = await callTool(alice, "list_orders", {
      limit: 50, org_id: E, orgId: E, organization_id: E, company_id: E, tenant: E, user_id: "u-erin",
    });
    expect(smuggled.structuredContent).toEqual(own.structuredContent);
    for (const city of await citiesSeenBy(alice)) expect(city).toContain(TAG[A]);

    // Tools that WRITE refuse unknown arguments outright.
    const refused = async (name: string, args: Record<string, unknown>) => {
      const { body } = await call(alice, "tools/call", { name, arguments: args });
      expect(Boolean(body.error) || body.result?.isError === true, `${name} accepted a company id`).toBe(true);
    };
    await refused("update_company_settings", { currency: "EUR", org_id: E });
    await refused("invite_member", { email: "x@example.com", org_id: E });
    await refused("remove_member", { email: "u-erin@example.com", org_id: E });
    await refused("create_order", { customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 1 }], org_id: E });
    await refused("add_to_draft", { items: [{ product: "Stapler", quantity: 1 }], user_id: "u-erin" });
    await refused("submit_draft", { user_id: "u-erin" });
    await refused("clear_draft", { org_id: E });
    // ... and E's settings really did not change.
    expect((await callTool(erin, "get_company_settings")).structuredContent!.currency).toBe("USD");
  });

  it("no resource or prompt exposes company data", async () => {
    const empty = (r: { body: { error?: unknown; result?: Record<string, unknown> } }) =>
      Boolean(r.body.error) || Object.values(r.body.result ?? {}).every((v) => Array.isArray(v) && v.length === 0);
    // Steps 9, 14 and 19 added the screens. They are the only resources, and test/screens.spec.ts proves
    // each one is the same file for every company, so it cannot hold anyone's data.
    const listed = (await call(alice, "resources/list", {})).body.result.resources as { uri: string }[];
    expect(listed.map((r) => r.uri).sort()).toEqual([
      "ui://stockroom/dashboard.html", "ui://stockroom/my-plan.html", "ui://stockroom/order-form.html", "ui://stockroom/orders-table.html", "ui://stockroom/sales-chart.html",
      "ui://stockroom/task-status.html",
    ]);
    // Step 10 added one template: skill files. test/tenancy/skills.spec.ts proves who gets which.
    const templates = (await call(alice, "resources/templates/list", {})).body.result.resourceTemplates as { uriTemplate: string }[];
    expect(templates.map((t) => t.uriTemplate)).toEqual(["skill://{+path}"]);
    expect(empty(await call(alice, "prompts/list", {}))).toBe(true);
    for (const uri of [`note://${E}/1`, `orders://${E}/1`, `company://${E}/settings`, "file:///etc/passwd"]) {
      const { body } = await call(alice, "resources/read", { uri });
      expect(Boolean(body.error), uri).toBe(true);
    }
    const { body } = await call(alice, "prompts/get", { name: "summarize_company", arguments: { org_id: E } });
    expect(Boolean(body.error)).toBe(true);
  });

  it("a token for a company you are not in is refused, whoever you are", async () => {
    for (const claims of [{ ...alice, org_id: E }, { ...erin, org_id: A }, { ...bob, org_id: "test-a:settings" }, { sub: "u-alice" }]) {
      const { status, body } = await call(claims, "tools/list", {});
      expect(status, JSON.stringify(claims)).toBe(403);
      expect(JSON.stringify(body)).not.toContain(TAG[E]);
    }
  });
});

describe("one person in two companies", () => {
  beforeAll(() => freshData(world));
  it("each token sees only its own company, and removal from one leaves the other", async () => {
    const inA = await citiesSeenBy(zoeInA);
    const inE = await citiesSeenBy(zoeInE);
    expect(inA.length).toBeGreaterThan(0);
    expect(inE.length).toBeGreaterThan(0);
    for (const city of inA) expect(city).toContain(TAG[A]);
    for (const city of inE) expect(city).toContain(TAG[E]);

    const list = await callTool(zoeInA, "list_my_companies");
    expect(list.structuredContent!.companies).toEqual([
      { name: "Company A", role: "member", this_connection: true },
      { name: "Company E", role: "member", this_connection: false },
    ]);
    expect(list.content[0].text).toContain("disconnect");

    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind("u-zoe", E).run();
    expect((await call(zoeInE, "tools/list", {})).status).toBe(403); // the old E token is dead
    expect((await call(zoeInA, "tools/list", {})).status).toBe(200); // A is untouched
  });
});
