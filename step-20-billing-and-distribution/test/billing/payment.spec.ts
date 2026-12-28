// Buying a plan, and the messages from Stripe. The attacks of plan.md, section 6: nobody but Stripe can change a plan,
// and a message can change only the company that this server wrote down beside its ID.
import { env, exports } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolError } from "../../src/db";
import { createCustomer } from "../../src/stripe";
import { callModern, callOnce } from "../helpers";
import { asCompany, ownerUrl, setPlan } from "../helpers.db";
import { A, alice, B, bob, carol, connectorUrl, E, erin, settings, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "../tenancy/world";
import { callsTo, eventBody, knock, PERIOD_END, pretend, startPretendStripe } from "./stripe-pretend";

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
beforeEach(async () => {
  startPretendStripe();
  for (const org of [A, B, E]) {
    for (const table of ["company_plans", "billing_refs", "stripe_events"]) {
      await asCompany(world.shared.query, org, `delete from public.${table} where org_id = $1`, [org]);
    }
  }
});
afterEach(() => { vi.unstubAllGlobals(); settings.DEV_DATABASE_URL = connectorUrl; });
afterAll(() => teardownTenancyData(world));

const planOf = async (org: string) =>
  (await asCompany(world.shared.query, org, "select plan, status, ends_at from public.company_plans where org_id = $1", [org]))[0] ?? null;
const eventsOf = async (org: string) =>
  Number((await asCompany(world.shared.query, org, "select count(*)::int as n from public.stripe_events where org_id = $1", [org]))[0].n);
const upgrade = (who: typeof alice, plan = "pro") => callOnce(who, "upgrade_plan", { plan });
const sessionIn = (url: string) => /cs_test_[\w-]+/.exec(url)![0];
// A company with a customer. It has no plan yet.
const buyer = async (who: typeof alice) => sessionIn((await upgrade(who)).structuredContent!.url);
const pay = (org: string, plan: "pro" | "team", more = {}) => pretend.subscriptions.set(`cus_${org}`, [{ plan, status: "active", ...more }]);
const about = (org: string, more = {}) => eventBody({ object: { id: "sub_0", customer: `cus_${org}` }, ...more });

describe("upgrade_plan", () => {
  it("gives an admin a Stripe link, charges nothing and changes nothing", async () => {
    const r = await upgrade(alice);
    expect(r.isError, r.content[0].text).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ page: "checkout", opened: false, url: expect.stringMatching(/^https:\/\/checkout\.stripe\.com\//) });
    expect(r.content[0].text).toMatch(/\$29 a month.*test mode/);
    expect(await planOf(A)).toBeNull();
    const [made] = callsTo("POST /v1/checkout/sessions");
    expect(made.params.get("line_items[0][price]")).toBe("price_of_stockroom_pro_monthly_usd");
    expect(made.params.get("mode")).toBe("subscription");
  });

  it("refuses a member, and Stripe hears nothing", async () => {
    const r = await upgrade(bob);
    expect(r.content[0].text).toMatch(/^403 Forbidden/);
    expect(pretend.calls).toEqual([]);
  });

  it("uses one customer per company, and closes the page that was open before", async () => {
    const first = await buyer(alice);
    expect((await upgrade(alice, "team")).isError).toBeFalsy();
    expect(callsTo("POST /v1/customers")).toHaveLength(1);
    expect(pretend.expired).toEqual([first]);
  });

  it("two admins at the same moment get one customer", async () => {
    await Promise.all([upgrade(alice), upgrade(alice)]);
    const rows = await asCompany(world.shared.query, A, "select 1 from public.billing_refs where org_id = $1 and kind = 'customer'", [A]);
    expect(rows).toHaveLength(1);
  });

  it("sends a company that pays already to Stripe's portal, even before the message about it arrived", async () => {
    await buyer(alice);
    pay(A, "pro");
    const r = await upgrade(alice, "team");
    expect(r.structuredContent).toMatchObject({ page: "portal", url: "https://billing.stripe.com/p/session/cus_test-a" });
    expect(callsTo("POST /v1/billing_portal/sessions")[0].params.get("configuration")).toBe("bpc_ours");
    expect(callsTo("POST /v1/checkout/sessions")).toHaveLength(1); // only the first one
  });

  it("asks an app that can open links to open it, and believes no answer about payment", async () => {
    const app = { elicitation: { url: {} } };
    const args = { name: "upgrade_plan", arguments: { plan: "pro" } };
    const asked = (await callModern(alice, "tools/call", args, app)).body.result;
    expect(asked.resultType).toBe("input_required");
    const [[field, request]] = Object.entries(asked.inputRequests) as [string, any][];
    expect(request).toMatchObject({ method: "elicitation/create", params: { mode: "url", url: expect.stringContaining("checkout.stripe.com") } });
    const reply = (action: string) =>
      callModern(alice, "tools/call", { ...args, requestState: asked.requestState, inputResponses: { [field]: { action } } }, app).then((r) => r.body.result);
    const opened = await reply("accept");
    expect(opened.structuredContent).toMatchObject({ opened: true });
    expect(opened.content[0].text).toMatch(/do not say that the plan changed/);
    expect(await planOf(A)).toBeNull();
    expect((await reply("decline")).content[0].text).toMatch(/^The user did not open/);
  });

  it("says nothing of Stripe's own words when Stripe is away", async () => {
    pretend.down = true;
    const r = await upgrade(alice);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/^Stripe did not answer/);
    expect(JSON.stringify(r)).not.toContain("cus_secret");
  });

  it.each(["sk_live_abc", "rk_live_abc", "", "not-set"])("refuses the key %j before anything is sent", async (key) => {
    const refused = createCustomer({ STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: "whsec_x" }, A);
    await expect(refused).rejects.toThrow(ToolError);
    await expect(refused).rejects.toThrow(/not set up/);
    expect(pretend.calls).toEqual([]);
  });
});

describe("a message from Stripe", () => {
  it("brings the plan of a finished checkout, and get_my_plan shows it", async () => {
    const session = await buyer(alice);
    pay(A, "pro");
    expect((await knock(eventBody({ type: "checkout.session.completed", object: { id: session } }))).status).toBe(200);
    expect(await planOf(A)).toMatchObject({ plan: "pro", status: "active", ends_at: null });
    expect((await callOnce(alice, "get_my_plan")).structuredContent).toMatchObject({ plan: "pro", units_limit: 3000 });
  });

  it("works for a company with a database of its own: the plan is in the shared one", async () => {
    await buyer(erin);
    pay(E, "team");
    await knock(about(E));
    expect((await callOnce(erin, "get_my_plan")).structuredContent).toMatchObject({ plan: "team" });
  });

  it.each([
    ["no signature", { header: null }],
    ["a made-up signature", { header: "t=1,v1=00" }],
    ["another secret", { secret: "whsec_somebody_else" }],
    ["a signature of an hour ago", { timestamp: Math.floor(Date.now() / 1000) - 3600 }],
  ])("is refused with %s", async (_name, sign) => {
    await buyer(alice);
    pay(A, "team");
    expect((await knock(about(A), sign)).status).toBe(400);
    expect(await planOf(A)).toBeNull();
  });

  it("is refused when one letter changed after it was signed, or when it is from live mode", async () => {
    await buyer(alice);
    pay(A, "team");
    const { default: Stripe } = await import("stripe");
    const body = about(A);
    const header = await Stripe.webhooks.generateTestHeaderStringAsync({
      payload: body, secret: env.STRIPE_WEBHOOK_SECRET as string, cryptoProvider: Stripe.createSubtleCryptoProvider(),
    } as Parameters<typeof Stripe.webhooks.generateTestHeaderStringAsync>[0]);
    expect((await knock(body.replace("cus_test-a", "cus_test-b"), { header })).status).toBe(400);
    expect((await knock(about(A, { livemode: true }))).status).toBe(400);
    expect(await planOf(A)).toBeNull();
  });

  it("changes only the company that the ID belongs to, whatever the message says", async () => {
    const session = await buyer(alice);
    await buyer(carol);
    pay(A, "pro");
    const lie = { metadata: { org_id: B, organizationId: B }, client_reference_id: B };
    await knock(eventBody({ type: "checkout.session.completed", object: { id: session, customer: "cus_test-b", ...lie } }));
    expect(await planOf(A)).toMatchObject({ plan: "pro" });
    expect(await planOf(B)).toBeNull();
  });

  it("does nothing for an ID that this server never wrote down", async () => {
    pretend.subscriptions.set("cus_stranger", [{ plan: "team", status: "active" }]);
    expect((await knock(eventBody({ object: { id: "sub_9", customer: "cus_stranger" } }))).status).toBe(200);
    expect(callsTo("GET /v1/subscriptions")).toEqual([]);
  });

  it("works once: the second time changes nothing", async () => {
    await buyer(alice);
    pay(A, "pro");
    const body = about(A, { id: "evt_twice" });
    await knock(body);
    pay(A, "team");
    expect((await knock(body)).status).toBe(200);
    expect(await planOf(A)).toMatchObject({ plan: "pro" });
    expect(await eventsOf(A)).toBe(1);
  });

  it("five copies at the same moment are handled once", async () => {
    await buyer(alice);
    pay(A, "pro");
    const asked = callsTo("GET /v1/subscriptions").length;
    const body = about(A, { id: "evt_five" });
    const all = await Promise.all(Array.from({ length: 5 }, () => knock(body)));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(callsTo("GET /v1/subscriptions")).toHaveLength(asked + 1);
  });

  it("that is old and comes late cannot bring a cancelled plan back", async () => {
    await buyer(alice);
    pretend.subscriptions.set("cus_test-a", [{ plan: "team", status: "canceled" }]);
    await knock(about(A, { type: "customer.subscription.deleted", created: 200 }));
    // Made earlier, when the plan was still running, and it says so.
    await knock(eventBody({ created: 100, object: { id: "sub_0", customer: "cus_test-a", status: "active", plan: "team" } }));
    expect(await planOf(A)).toMatchObject({ plan: "free", status: "canceled" });
  });

  it("is sent again by Stripe when Stripe itself could not be asked, and then works", async () => {
    await buyer(alice);
    pay(A, "pro");
    pretend.down = true;
    const body = about(A, { id: "evt_again" });
    expect((await knock(body)).status).toBe(500);
    expect(await eventsOf(A)).toBe(0);
    pretend.down = false;
    expect((await knock(body)).status).toBe(200);
    expect(await planOf(A)).toMatchObject({ plan: "pro" });
  });

  it("is answered with 500 when Neon is away, so that Stripe tries again", async () => {
    await buyer(alice);
    settings.DEV_DATABASE_URL = ownerUrl().replace(/:\d+\//, ":1/");
    expect((await knock(about(A))).status).toBe(500);
  });

  it("keeps the plan while a failed payment is tried again, and until the last day of a cancelled one", async () => {
    await buyer(alice);
    pay(A, "pro", { status: "past_due" });
    await knock(about(A));
    expect((await callOnce(alice, "get_my_plan")).structuredContent).toMatchObject({ plan: "pro", payment_problem: true });
    pay(A, "pro", { cancel_at_period_end: true });
    await knock(about(A));
    expect((await callOnce(alice, "get_my_plan")).structuredContent).toMatchObject({ plan: "pro", ends_on: new Date(PERIOD_END * 1000).toISOString().slice(0, 10) });
  });

  it("is not needed for a plan to end: two days after its last day it is Free", async () => {
    await setPlan(world.shared.query, A, "team", new Date(Date.now() - 2 * 86_400_000).toISOString());
    expect((await callOnce(alice, "get_my_plan")).structuredContent).toMatchObject({ plan: "free", units_limit: 100 });
  });
});

describe("the tables", () => {
  it("the server's own role sees no Stripe ID of another company, and can list none", async () => {
    await buyer(alice);
    await buyer(carol);
    expect(await world.app.query("select * from public.billing_refs")).toEqual([]);
    const seen = await asCompany(world.app.query, A, "select distinct org_id from public.billing_refs");
    expect(seen).toEqual([{ org_id: A }]);
    expect((await world.app.query("select public.company_of_stripe_id('cus_test-b') as org"))[0].org).toBe(B);
    // The door is closed again afterwards.
    expect(await asCompany(world.app.query, A, "select 1 from public.billing_refs where stripe_id = 'cus_test-b'")).toEqual([]);
  });

  it("the server's own role cannot change or delete an ID or an event", async () => {
    for (const sql of ["update public.billing_refs set org_id = 'x'", "delete from public.billing_refs", "delete from public.stripe_events", "delete from public.company_plans"]) {
      await expect(asCompany(world.app.query, A, sql), sql).rejects.toThrow(/permission denied/);
    }
  });
});

describe("the page /billing", () => {
  const base = () => env.BETTER_AUTH_URL as string;
  const origin = () => new URL(base()).origin;
  const fetchPage = (path: string, init?: RequestInit) => exports.default.fetch(new Request(`${base()}${path}`, init));
  // A real session of a new person, who is put into company A with this role.
  async function signUp(role: string): Promise<string> {
    const email = `${crypto.randomUUID()}@example.com`;
    const res = await fetchPage("/api/auth/sign-up/email", {
      method: "POST", headers: { "content-type": "application/json", origin: origin() },
      body: JSON.stringify({ email, name: "Page user", password: "a long password 1" }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const { user } = (await res.json()) as { user: { id: string } };
    await env.AUTH_DB.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)')
      .bind(crypto.randomUUID(), A, user.id, role, new Date().toISOString()).run();
    return res.headers.get("set-cookie")!.split(";")[0];
  }
  const buy = (cookie: string, body: unknown, headers: Record<string, string> = {}) =>
    fetchPage("/billing/checkout", { method: "POST", headers: { cookie, origin: origin(), "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  it("shows an admin only the companies they run, and opens Stripe's page", async () => {
    const cookie = await signUp("admin");
    const page = (await (await fetchPage("/billing/companies", { headers: { cookie } })).json()) as { companies: { id: string }[] };
    // The other one is the company that every new person gets.
    expect(page.companies).toHaveLength(2);
    expect(page.companies.map((c) => c.id)).toContain(A);
    const res = await buy(cookie, { organizationId: A, plan: "pro" });
    expect(await res.json()).toEqual({ url: expect.stringContaining("checkout.stripe.com") });
  });

  it("refuses another company, a member, another website and nobody", async () => {
    const admin = await signUp("admin");
    const member = await signUp("member");
    const wish = { organizationId: A, plan: "pro" };
    expect((await buy(admin, { ...wish, organizationId: B })).status).toBe(403);
    expect((await buy(member, wish)).status).toBe(403);
    expect((await buy(admin, wish, { origin: "https://evil.example" })).status).toBe(403);
    expect((await buy(admin, wish, { "content-type": "text/plain" })).status).toBe(415);
    expect((await buy("", wish)).status).toBe(401);
    expect((await buy(admin, { ...wish, plan: "free" })).status).toBe(400);
    expect(pretend.calls).toEqual([]);
  });

  it("the page after payment changes nothing, however often it is opened", async () => {
    expect((await fetchPage("/billing/done")).status).toBe(200);
    expect((await fetchPage("/billing/done?cancelled=1")).status).toBe(200);
    expect(await planOf(A)).toBeNull();
  });

  it("with UPGRADE_LINKS off there is nothing to buy: no tool, no price, no link, no page", async () => {
    const vars = env as unknown as { UPGRADE_LINKS: string };
    vars.UPGRADE_LINKS = "off";
    try {
      const tools = (await callModern(alice, "tools/list", {})).body.result.tools as { name: string }[];
      expect(tools.some((t) => t.name === "upgrade_plan")).toBe(false);
      const plan = await callOnce(alice, "get_my_plan");
      expect(plan.structuredContent).toMatchObject({ plans: [], manage_url: null });
      expect(JSON.stringify(plan)).not.toMatch(/\$29|\/billing|upgrade/);
    } finally {
      vars.UPGRADE_LINKS = "on";
    }
  });
});
