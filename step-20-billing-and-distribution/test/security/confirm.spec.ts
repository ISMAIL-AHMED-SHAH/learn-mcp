// "Are you sure?" for every tool that cannot be undone, and every way to get around the question.
import { createRequestStateCodec } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_SECONDS } from "../../src/confirm";
import { FORM_PASS } from "../../src/sales-tools";
import { alice, bob, callModern, callOnce, carol, type Claims, tokenIn, type ToolResult } from "../helpers";
import { asCompany } from "../helpers.db";
import { freshData, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "../tenancy/world";

const FORMS = { elicitation: { form: {} } };
const email = "ayesha.khan@example.com";
const items = [{ product: "Stapler", quantity: 2 }];
const order = { customer_email: email, items };
const REMOVE_BOB = { email: "u-bob@example.com" };
type Asked = { resultType: string; requestState: string; inputRequests: { confirm: { params: { message: string; requestedSchema: unknown } } } };

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));
beforeEach(() => freshData(world));
afterEach(() => void vi.useRealTimers());

const orders = async (org = "test-a") => Number((await asCompany(world.shared.query, org, "select count(*)::int as n from public.orders where org_id = $1", [org]))[0].n);
const isMember = async (user: string, org = "test-a") =>
  (await env.AUTH_DB.prepare('SELECT 1 AS x FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind(user, org).first()) !== null;
const addMember = (user: string, org: string, role: string) =>
  env.AUTH_DB.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)').bind(`${user}-${org}-again`, org, user, role, new Date().toISOString()).run();

// An app that can show forms. more: what it sends along on the second call.
const formCall = (who: Claims, name: string, args: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  callModern(who, "tools/call", { name, arguments: args, ...more }, FORMS).then((r) => r.body);
const typed = (text: string) => ({ inputResponses: { confirm: { action: "accept", content: { typed: text } } } });
const ask = async (who: Claims, name: string, args: Record<string, unknown>) => (await formCall(who, name, args)).result as Asked;
const text = (body: { result?: ToolResult }) => body.result!.content[0].text;

describe("in an app that shows forms", () => {
  it("asks the person first, says exactly what will happen, and acts after the right word", async () => {
    const asked = await ask(alice, "remove_member", REMOVE_BOB);
    expect(asked.resultType).toBe("input_required");
    expect(asked.inputRequests.confirm.params.message).toContain("Remove u-bob@example.com (member) from your company");
    expect(await isMember("u-bob")).toBe(true);

    const done = await formCall(alice, "remove_member", REMOVE_BOB, { ...typed("U-Bob@example.com"), requestState: asked.requestState });
    expect(done.result.structuredContent).toEqual({ removed: "u-bob@example.com" });
    expect(await isMember("u-bob")).toBe(false);
    await addMember("u-bob", "test-a", "member");
  });

  it("the form asks for one word and never for a secret", async () => {
    const asked = await ask(alice, "create_order", order);
    expect(asked.inputRequests.confirm.params.requestedSchema).toEqual({
      type: "object", required: ["typed"], properties: { typed: { type: "string", title: "Type save to confirm", maxLength: 300 } },
    });
    expect(JSON.stringify(asked.inputRequests)).not.toMatch(/password|card|token/i);
  });

  it("the wrong word, a no, a closed form and an answer without a word change nothing", async () => {
    const answers = [
      typed("yes"), typed(""),
      { inputResponses: { confirm: { action: "decline" } } }, { inputResponses: { confirm: { action: "cancel" } } }, { inputResponses: { confirm: { action: "accept" } } },
    ];
    for (const answer of answers) {
      const asked = await ask(alice, "create_order", order);
      const r = await formCall(alice, "create_order", order, { ...answer, requestState: asked.requestState });
      expect(r.result.isError, JSON.stringify(answer)).toBe(true);
      expect(text(r)).toContain("Nothing was changed");
    }
    expect(await orders()).toBe(250);
  });

  it("refuses a missing seal, and asks again when only the answer is missing", async () => {
    const asked = await ask(alice, "create_order", order);
    expect(text(await formCall(alice, "create_order", order, typed("save")))).toContain("without the sealed question");
    expect((await formCall(alice, "create_order", order, { requestState: asked.requestState })).result.resultType).toBe("input_required");
    expect(await orders()).toBe(250);
  });

  it("refuses a changed seal, and one that was signed with another key", async () => {
    const { requestState } = await ask(alice, "create_order", order);
    const [version, body, signature] = requestState.split(".");
    const inside = JSON.parse(atob(body.replaceAll("-", "+").replaceAll("_", "/")));
    const later = btoa(JSON.stringify({ ...inside, exp: inside.exp + 9999 })).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
    const forged = await createRequestStateCodec({ key: "an-attacker-does-not-know-the-key-0123" }).mint(inside.p);
    for (const bad of [`${version}.${later}.${signature}`, forged, "nonsense", `${requestState}x`]) {
      const r = await formCall(alice, "create_order", order, { ...typed("save"), requestState: bad });
      expect(r.error.data).toEqual({ reason: "invalid_request_state" });
    }
    expect(await orders()).toBe(250);
  });

  it("refuses it after ten minutes", async () => {
    const { requestState } = await ask(alice, "create_order", order);
    vi.useFakeTimers({ now: Date.now() + (CONFIRM_SECONDS + 5) * 1000, toFake: ["Date"] });
    const r = await formCall(alice, "create_order", order, { ...typed("save"), requestState });
    expect(r.error.data).toEqual({ reason: "invalid_request_state" });
    vi.useRealTimers();
    expect(await orders()).toBe(250);
  });

  it("refuses it from a colleague, from a user of ANOTHER COMPANY, and from another app of the same person", async () => {
    const { requestState } = await ask(alice, "create_order", order);
    for (const who of [bob, carol, { ...alice, azp: "another-app" }]) {
      const r = await formCall(who, "create_order", order, { ...typed("save"), requestState });
      expect(r.error.data, String(who.sub)).toEqual({ reason: "invalid_request_state" });
    }
    expect([await orders(), await orders("test-b")]).toEqual([250, 250]);
  });

  it("refuses it from the SAME person connected to another company", async () => {
    await addMember("u-alice", "test-b", "admin");
    const { requestState } = await ask(alice, "create_order", order);
    const r = await formCall({ ...alice, org_id: "test-b" }, "create_order", order, { ...typed("save"), requestState });
    expect(r.error.data).toEqual({ reason: "invalid_request_state" });
    expect(await orders("test-b")).toBe(250);
    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "id" = ?1').bind("u-alice-test-b-again").run();
  });

  it("refuses it for another tool and for changed input", async () => {
    const { requestState } = await ask(alice, "create_order", order);
    const more = { ...order, items: [{ product: "Stapler", quantity: 900 }] };
    expect(text(await formCall(alice, "create_order", more, { ...typed("save"), requestState }))).toContain("for something else");
    expect(text(await formCall(alice, "remove_member", REMOVE_BOB, { ...typed("u-bob@example.com"), requestState }))).toContain("for something else");
    expect([await orders(), await isMember("u-bob")]).toEqual([250, true]);
  });

  it("works once: the same yes cannot save two orders, not even at the same moment", async () => {
    const { requestState } = await ask(alice, "create_order", order);
    const both = await Promise.all([1, 2, 3].map(() => formCall(alice, "create_order", order, { ...typed("save"), requestState })));
    expect(both.filter((r) => !r.result.isError)).toHaveLength(1);
    expect(text(both.find((r) => r.result.isError)!)).toContain("already used");
    expect(await orders()).toBe(251);
  });

  it("a yes from before a price change does not count for the new price", async () => {
    const { requestState } = await ask(alice, "create_order", order);
    await asCompany(world.shared.query, "test-a", "update public.products set list_price = list_price * 10 where org_id = 'test-a'");
    expect(text(await formCall(alice, "create_order", order, { ...typed("save"), requestState }))).toContain("for something else");
    expect(await orders()).toBe(250);
  });

  it("an admin who was demoted between the question and the answer is refused", async () => {
    const { requestState } = await ask(alice, "remove_member", REMOVE_BOB);
    const role = (r: string) => env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "id" = \'m1\'').bind(r).run();
    await role("member");
    try {
      expect(text(await formCall(alice, "remove_member", REMOVE_BOB, { ...typed("u-bob@example.com"), requestState }))).toMatch(/^403/);
    } finally {
      await role("admin");
    }
    expect(await isMember("u-bob")).toBe(true);
  });

  it("the model cannot answer for the person with a token from the fallback", async () => {
    const token = tokenIn(await callOnce(alice, "create_order", order))!; // from an app without forms
    const r = await formCall(alice, "create_order", { ...order, confirmation_token: token });
    expect(r.result.resultType).toBe("input_required");
    expect((await formCall(alice, "create_order", order, { ...typed("save"), requestState: token })).result.isError).toBe(true);
    expect(await orders()).toBe(250);
  });

  it("the seal shows no personal data: the app can read it", async () => {
    const { requestState } = await ask(alice, "create_order", order);
    const inside = atob(requestState.split(".")[1].replaceAll("-", "+").replaceAll("_", "/"));
    expect(Object.keys(JSON.parse(inside).p).sort()).toEqual(["once", "seen", "tool", "way"]);
    expect(inside).not.toMatch(/ayesha|u-alice|test-a/i);
  });
});

describe("in an app without forms: two calls", () => {
  it("the first call changes nothing and returns a summary with a token; the second acts", async () => {
    const first = await callOnce(alice, "create_order", order);
    expect(first.isError).toBe(true);
    expect(first.content[0].text).toMatch(/^CONFIRMATION NEEDED\. Nothing has happened yet\./);
    expect(first.content[0].text).toContain("Ayesha Khan");
    expect(await orders()).toBe(250);
    const second = await callOnce(alice, "create_order", { ...order, confirmation_token: tokenIn(first) });
    expect(second.isError).toBeFalsy();
    expect(await orders()).toBe(251);
    expect((await callOnce(alice, "create_order", { ...order, confirmation_token: tokenIn(first) })).content[0].text).toContain("already used");
    expect(await orders()).toBe(251);
  });

  it("refuses the token from a colleague, ANOTHER COMPANY, another input, another tool, late, changed or used as a form answer", async () => {
    const token = async () => tokenIn(await callOnce(alice, "create_order", order))!;
    const refused = async (who: Claims, name: string, args: Record<string, unknown>) => {
      const r = await callOnce(who, name, args);
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(/not valid or has expired|for something else/);
    };
    await refused(bob, "create_order", { ...order, confirmation_token: await token() });
    await refused(carol, "create_order", { ...order, confirmation_token: await token() });
    await refused(alice, "create_order", { ...order, items: [{ product: "Stapler", quantity: 3 }], confirmation_token: await token() });
    await refused(alice, "remove_member", { ...REMOVE_BOB, confirmation_token: await token() });
    await refused(alice, "create_order", { ...order, confirmation_token: `${await token()}x` });
    const { requestState } = await ask(alice, "create_order", order);
    await refused(alice, "create_order", { ...order, confirmation_token: requestState });
    const old = await token();
    vi.useFakeTimers({ now: Date.now() + (CONFIRM_SECONDS + 5) * 1000, toFake: ["Date"] });
    await refused(alice, "create_order", { ...order, confirmation_token: old });
    vi.useRealTimers();
    expect([await orders(), await orders("test-b"), await isMember("u-bob")]).toEqual([250, 250, true]);
  });
});

describe("every tool that cannot be undone", () => {
  const CSV = `customer_email,order_date,product,quantity\n${email},2025-01-05,Stapler,1`;
  const DRAFT = { customer_email: email, items };
  const DANGEROUS: Record<string, { args: Record<string, unknown>; says: string; first?: () => Promise<unknown> }> = {
    create_order: { args: order, says: "Save this order for Ayesha Khan" },
    submit_draft: { args: {}, says: "Save your draft as a real order", first: () => callOnce(alice, "add_to_draft", DRAFT) },
    clear_draft: { args: {}, says: "Throw away your draft order", first: () => callOnce(alice, "add_to_draft", DRAFT) },
    invite_member: { args: { email: "new@example.com", role: "admin" }, says: "as an ADMIN" },
    remove_member: { args: REMOVE_BOB, says: "They lose access at once" },
    add_policy_document: { args: { name: "x.md", content: "1. A rule." }, says: "Add the policy document x.md" },
    update_company_playbook: { args: { monthly_revenue_target: 1 }, says: "What is replaced cannot be brought back" },
    bulk_import_orders: { args: { csv: CSV }, says: "Import 1 row(s)" },
  };
  // approve_report needs a finished report: its question is tested in test/reports.spec.ts.
  it.each(Object.keys(DANGEROUS))("%s asks first, in both kinds of app", async (name) => {
    const { args, says, first } = DANGEROUS[name];
    await first?.();
    const asked = await ask(alice, name, args);
    expect(asked.resultType).toBe("input_required");
    expect(asked.inputRequests.confirm.params.message).toContain(says);
    const plain = await callOnce(alice, name, args);
    expect(plain.content[0].text).toMatch(/^CONFIRMATION NEEDED/);
    expect(plain.content[0].text).toContain(says);
    expect(await orders()).toBe(250);
  });

  it("an import says how many rows get today's price, and only then", async () => {
    const head = "customer_email,order_date,product,quantity,unit_price";
    const some = await callOnce(alice, "bulk_import_orders", { csv: `${head}\n${email},2025-01-05,Stapler,1,10\n${email},2025-01-06,Stapler,1,` });
    expect(some.content[0].text).toContain("1 row(s) have no price, so they get today's catalog price");
    const none = await callOnce(alice, "bulk_import_orders", { csv: `${head}\n${email},2025-01-05,Stapler,1,10` });
    expect(none.content[0].text).toMatch(/^CONFIRMATION NEEDED/);
    expect(none.content[0].text).not.toContain("no price");
    expect(await orders()).toBe(250);
  });

  // A report is private and can be cancelled until it is approved. It asks only when it takes a big part of the
  // company's monthly units: test/billing/limits.spec.ts.
  const COSTLY = ["generate_sales_report", "start_sales_report"];

  it("no other tool that writes is left without a question, unless it can be undone", async () => {
    const { result } = (await callModern(alice, "tools/list", {})).body;
    const writers = (result.tools as { name: string; annotations: { readOnlyHint: boolean }; inputSchema: { properties: object } }[]).filter((t) => !t.annotations.readOnlyHint);
    const asking = writers.filter((t) => "confirmation_token" in t.inputSchema.properties).map((t) => t.name);
    expect(asking.sort()).toEqual([...Object.keys(DANGEROUS), "approve_report", ...COSTLY].sort());
    // Settings and the draft can simply be changed back. upgrade_plan only leads to a page, and paying there is the
    // person's yes. The form's Save button is itself the person's yes.
    expect(writers.map((t) => t.name).filter((n) => !asking.includes(n)).sort()).toEqual(
      ["add_to_draft", "save_order_form", "update_company_settings", "upgrade_plan"]);
  });

  it("a member is told no before any question", async () => {
    for (const name of ["invite_member", "remove_member", "add_policy_document", "update_company_playbook", "bulk_import_orders"]) {
      expect((await callOnce(bob, name, DANGEROUS[name].args)).content[0].text, name).toMatch(/^403 Forbidden/);
    }
  });
});

describe("the order form's Save button", () => {
  const open = async (who: Claims) => callOnce(who, "open_order_form");
  it("saves with the pass of an open form, once, and the pass is not where the model reads", async () => {
    const form = await open(alice);
    const form_pass = form._meta![FORM_PASS];
    expect(JSON.stringify([form.content, form.structuredContent])).not.toContain(form_pass);
    // A mistake does not use the form up.
    expect((await callOnce(alice, "save_order_form", { ...order, customer_email: "nobody@example.com", form_pass })).isError).toBe(true);
    expect((await callOnce(alice, "save_order_form", { ...order, form_pass })).isError).toBeFalsy();
    expect((await callOnce(alice, "save_order_form", { ...order, form_pass })).content[0].text).toContain("already saved");
    expect(await orders()).toBe(251);
  });

  it("refuses a model that calls it by itself, a pass of somebody else, and a confirmation token", async () => {
    const theirs = (await open(carol))._meta![FORM_PASS];
    const token = tokenIn(await callOnce(alice, "create_order", order));
    for (const form_pass of ["x", theirs, token]) {
      expect((await callOnce(alice, "save_order_form", { ...order, form_pass })).content[0].text).toContain("Only an open order form");
    }
    expect(await orders()).toBe(250);
  });

  it("is hidden from the model in apps that follow MCP Apps", async () => {
    const { result } = (await callModern(alice, "tools/list", {})).body;
    expect((result.tools as { name: string; _meta?: unknown }[]).find((t) => t.name === "save_order_form")!._meta).toEqual({ ui: { visibility: ["app"] } });
  });
});
