// "Are you sure?" for every tool that cannot be undone, and every way to get around the question.
import { createRequestStateCodec } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_SECONDS } from "../../src/confirm";
import { FORM_PASS } from "../../src/order-tools";
import { alice, bob, callModern, callOnce, carol, type Claims, tokenIn, type ToolResult } from "../helpers";
import { asCompany } from "../helpers.db";
import { countOrders, freshData, setupTenancyAuth, setupTenancyData, statusOf, teardownTenancyData, type World } from "../tenancy/world";

const FORMS = { elicitation: { form: {} } };
const order = { order_no: 7, reason: "Not needed" }; // order 7 waits for approval
const milk = { supplier: "Indus Dairy", items: [{ sku: "MILK-1", quantity: 2 }] };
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

const untouched = async () => expect(await statusOf(world, 7)).toBe("waiting_approval");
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
    const asked = await ask(alice, "cancel_purchase_order", order);
    expect(asked.inputRequests.confirm.params.requestedSchema).toEqual({
      type: "object", required: ["typed"], properties: { typed: { type: "string", title: "Type cancel to confirm", maxLength: 300 } },
    });
    expect(JSON.stringify(asked.inputRequests)).not.toMatch(/password|card|token/i);
  });

  it("the wrong word, a no, a closed form and an answer without a word change nothing", async () => {
    const answers = [
      typed("yes"), typed(""),
      { inputResponses: { confirm: { action: "decline" } } }, { inputResponses: { confirm: { action: "cancel" } } }, { inputResponses: { confirm: { action: "accept" } } },
    ];
    for (const answer of answers) {
      const asked = await ask(alice, "cancel_purchase_order", order);
      const r = await formCall(alice, "cancel_purchase_order", order, { ...answer, requestState: asked.requestState });
      expect(r.result.isError, JSON.stringify(answer)).toBe(true);
      expect(text(r)).toContain("Nothing was changed");
    }
    await untouched();
  });

  it("refuses a missing seal, and asks again when only the answer is missing", async () => {
    const asked = await ask(alice, "cancel_purchase_order", order);
    expect(text(await formCall(alice, "cancel_purchase_order", order, typed("cancel")))).toContain("without the sealed question");
    expect((await formCall(alice, "cancel_purchase_order", order, { requestState: asked.requestState })).result.resultType).toBe("input_required");
    await untouched();
  });

  it("refuses a changed seal, and one that was signed with another key", async () => {
    const { requestState } = await ask(alice, "cancel_purchase_order", order);
    const [version, body, signature] = requestState.split(".");
    const inside = JSON.parse(atob(body.replaceAll("-", "+").replaceAll("_", "/")));
    const later = btoa(JSON.stringify({ ...inside, exp: inside.exp + 9999 })).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
    const forged = await createRequestStateCodec({ key: "an-attacker-does-not-know-the-key-0123" }).mint(inside.p);
    for (const bad of [`${version}.${later}.${signature}`, forged, "nonsense", `${requestState}x`]) {
      const r = await formCall(alice, "cancel_purchase_order", order, { ...typed("cancel"), requestState: bad });
      expect(r.error.data).toEqual({ reason: "invalid_request_state" });
    }
    await untouched();
  });

  it("refuses it after ten minutes", async () => {
    const { requestState } = await ask(alice, "cancel_purchase_order", order);
    vi.useFakeTimers({ now: Date.now() + (CONFIRM_SECONDS + 5) * 1000, toFake: ["Date"] });
    const r = await formCall(alice, "cancel_purchase_order", order, { ...typed("cancel"), requestState });
    expect(r.error.data).toEqual({ reason: "invalid_request_state" });
    vi.useRealTimers();
    await untouched();
  });

  it("refuses it from a colleague, from a user of ANOTHER COMPANY, and from another app of the same person", async () => {
    const { requestState } = await ask(alice, "cancel_purchase_order", order);
    for (const who of [bob, carol, { ...alice, azp: "another-app" }]) {
      const r = await formCall(who, "cancel_purchase_order", order, { ...typed("cancel"), requestState });
      expect(r.error.data, String(who.sub)).toEqual({ reason: "invalid_request_state" });
    }
    await untouched();
  });

  it("refuses it from the SAME person connected to another company", async () => {
    await addMember("u-alice", "test-b", "admin");
    const { requestState } = await ask(alice, "cancel_purchase_order", order);
    const r = await formCall({ ...alice, org_id: "test-b" }, "cancel_purchase_order", order, { ...typed("cancel"), requestState });
    expect(r.error.data).toEqual({ reason: "invalid_request_state" });
    await untouched();
    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "id" = ?1').bind("u-alice-test-b-again").run();
  });

  it("refuses it for another tool and for changed input", async () => {
    const { requestState } = await ask(alice, "cancel_purchase_order", order);
    const more = { ...order, order_no: 5 };
    expect(text(await formCall(alice, "cancel_purchase_order", more, { ...typed("cancel"), requestState }))).toContain("for something else");
    expect(text(await formCall(alice, "remove_member", REMOVE_BOB, { ...typed("u-bob@example.com"), requestState }))).toContain("for something else");
    await untouched();
    expect(await isMember("u-bob")).toBe(true);
  });

  it("works once: the same yes cannot invite three times, not even at the same moment", async () => {
    const invite = { email: "once@example.com", role: "member" };
    const { requestState } = await ask(alice, "invite_member", invite);
    const all = await Promise.all([1, 2, 3].map(() => formCall(alice, "invite_member", invite, { ...typed("once@example.com"), requestState })));
    expect(all.filter((r) => !r.result.isError), JSON.stringify(all.map(text))).toHaveLength(1);
    expect(text(all.find((r) => r.result.isError)!)).toContain("already used");
  });

  it("a yes from before the order changed does not count for the new one", async () => {
    const { requestState } = await ask(alice, "cancel_purchase_order", order);
    await asCompany(world.shared.query, "test-a", "update public.purchase_order_lines set quantity = quantity * 10 where org_id = 'test-a' and order_no = 7");
    expect(text(await formCall(alice, "cancel_purchase_order", order, { ...typed("cancel"), requestState }))).toContain("for something else");
    await untouched();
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
    const token = tokenIn(await callOnce(alice, "cancel_purchase_order", order))!; // from an app without forms
    const r = await formCall(alice, "cancel_purchase_order", { ...order, confirmation_token: token });
    expect(r.result.resultType).toBe("input_required");
    expect((await formCall(alice, "cancel_purchase_order", order, { ...typed("cancel"), requestState: token })).result.isError).toBe(true);
    await untouched();
  });

  it("the seal shows no personal data: the app can read it", async () => {
    const { requestState } = await ask(alice, "cancel_purchase_order", order);
    const inside = atob(requestState.split(".")[1].replaceAll("-", "+").replaceAll("_", "/"));
    expect(Object.keys(JSON.parse(inside).p).sort()).toEqual(["once", "seen", "tool", "way"]);
    expect(inside).not.toMatch(/punjab|u-alice|test-a/i);
  });
});

describe("in an app without forms: two calls", () => {
  it("the first call changes nothing and returns a summary with a token; the second acts", async () => {
    const first = await callOnce(alice, "cancel_purchase_order", order);
    expect(first.isError).toBe(true);
    expect(first.content[0].text).toMatch(/^CONFIRMATION NEEDED\. Nothing has happened yet\./);
    expect(first.content[0].text).toContain("Punjab Mills");
    await untouched();
    const second = await callOnce(alice, "cancel_purchase_order", { ...order, confirmation_token: tokenIn(first) });
    expect(second.isError).toBeFalsy();
    expect(await statusOf(world, 7)).toBe("cancelled");
    expect((await callOnce(alice, "cancel_purchase_order", { ...order, confirmation_token: tokenIn(first) })).isError).toBe(true);
  });

  it("refuses the token from a colleague, ANOTHER COMPANY, another input, another tool, late, changed or used as a form answer", async () => {
    const token = async () => tokenIn(await callOnce(alice, "cancel_purchase_order", order))!;
    const refused = async (who: Claims, name: string, args: Record<string, unknown>) => {
      const r = await callOnce(who, name, args);
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(/not valid or has expired|for something else/);
    };
    // receive_delivery is for everybody, and order 2 of company B can be received, so only the token stands in the way.
    const receive = { order_no: 5 };
    await refused(bob, "receive_delivery", { ...receive, confirmation_token: tokenIn(await callOnce(alice, "receive_delivery", receive)) });
    await refused(carol, "receive_delivery", { order_no: 2, confirmation_token: tokenIn(await callOnce(alice, "receive_delivery", receive)) });
    await refused(alice, "cancel_purchase_order", { ...order, reason: "Another reason", confirmation_token: await token() });
    await refused(alice, "remove_member", { ...REMOVE_BOB, confirmation_token: await token() });
    await refused(alice, "cancel_purchase_order", { ...order, confirmation_token: `${await token()}x` });
    const { requestState } = await ask(alice, "cancel_purchase_order", order);
    await refused(alice, "cancel_purchase_order", { ...order, confirmation_token: requestState });
    const old = await token();
    vi.useFakeTimers({ now: Date.now() + (CONFIRM_SECONDS + 5) * 1000, toFake: ["Date"] });
    await refused(alice, "cancel_purchase_order", { ...order, confirmation_token: old });
    vi.useRealTimers();
    await untouched();
    expect(await isMember("u-bob")).toBe(true);
  });
});

describe("every tool that cannot be undone", () => {
  const draft = () => callOnce(alice, "add_to_draft", { items: [{ product: "MILK-1", quantity: 30 }] });
  const DANGEROUS: Record<string, { args: Record<string, unknown>; says: string; first?: () => Promise<unknown> }> = {
    approve_purchase_order: { args: { order_no: 7 }, says: "Approve order #7 to Punjab Mills, total 363600 PKR" },
    cancel_purchase_order: { args: { order_no: 5, reason: "x" }, says: "It was already SENT" },
    receive_delivery: { args: { order_no: 5 }, says: "Did ALL of it arrive?" },
    submit_draft: { args: {}, says: "Indus Dairy", first: draft },
    clear_draft: { args: {}, says: "Throw away your draft order", first: draft },
    invite_member: { args: { email: "new@example.com", role: "admin" }, says: "as an ADMIN" },
    remove_member: { args: REMOVE_BOB, says: "They lose access at once" },
    update_company_settings: { args: { approval_limit: 900000 }, says: "900000" },
    update_company_playbook: { args: { cover_days: 1 }, says: "What is replaced cannot be brought back" },
  };
  it.each(Object.keys(DANGEROUS))("%s asks first, in both kinds of app", async (name) => {
    const { args, says, first } = DANGEROUS[name];
    await first?.();
    const asked = await ask(alice, name, args);
    expect(asked.resultType).toBe("input_required");
    expect(asked.inputRequests.confirm.params.message).toContain(says);
    const plain = await callOnce(alice, name, args);
    expect(plain.content[0].text).toMatch(/^CONFIRMATION NEEDED/);
    expect(plain.content[0].text).toContain(says);
    await untouched();
  });

  it("no other tool that writes is left without a question, unless it can be undone", async () => {
    const { result } = (await callModern(alice, "tools/list", {})).body;
    const writers = (result.tools as { name: string; annotations: { readOnlyHint: boolean }; inputSchema: { properties: object } }[]).filter((t) => !t.annotations.readOnlyHint);
    const asking = writers.filter((t) => "confirmation_token" in t.inputSchema.properties).map((t) => t.name);
    expect(asking.sort()).toEqual(Object.keys(DANGEROUS).sort());
    // A draft can be changed back, a wrong movement is put right with the opposite one, and terms are typed again. The form's Save button is
    // itself the person's yes. mark_order_sent sends nothing.
    expect(writers.map((t) => t.name).filter((n) => !asking.includes(n)).sort()).toEqual(
      ["add_to_draft", "mark_order_sent", "record_stock_movement", "save_product", "save_reorder_form", "save_supplier"]);
  });

  it("a member is told no before any question", async () => {
    for (const name of ["approve_purchase_order", "cancel_purchase_order", "invite_member", "remove_member", "update_company_settings", "update_company_playbook"]) {
      expect((await callOnce(bob, name, DANGEROUS[name].args)).content[0].text, name).toMatch(/^403 Forbidden/);
    }
  });
});

describe("the reorder form's Save button", () => {
  const open = async (who: Claims) => callOnce(who, "open_reorder_form");
  it("saves with the pass of an open form, once, and the pass is not where the model reads", async () => {
    const form = await open(alice);
    const form_pass = form._meta![FORM_PASS];
    expect(JSON.stringify([form.content, form.structuredContent])).not.toContain(form_pass);
    // A mistake does not use the form up.
    expect((await callOnce(alice, "save_reorder_form", { ...milk, supplier: "Nobody", form_pass })).isError).toBe(true);
    expect((await callOnce(alice, "save_reorder_form", { ...milk, form_pass })).isError).toBeFalsy();
    expect((await callOnce(alice, "save_reorder_form", { ...milk, form_pass })).content[0].text).toContain("already saved");
    expect(await countOrders(world)).toBe(8);
  });

  it("refuses a model that calls it by itself, a pass of somebody else, and a confirmation token", async () => {
    const theirs = (await open(carol))._meta![FORM_PASS];
    const token = tokenIn(await callOnce(alice, "cancel_purchase_order", order));
    for (const form_pass of ["x", theirs, token]) {
      expect((await callOnce(alice, "save_reorder_form", { ...milk, form_pass })).content[0].text).toContain("Only an open");
    }
    expect(await countOrders(world)).toBe(7);
  });

  it("is hidden from the model in apps that follow MCP Apps", async () => {
    const { result } = (await callModern(alice, "tools/list", {})).body;
    expect((result.tools as { name: string; _meta?: unknown }[]).find((t) => t.name === "save_reorder_form")!._meta).toEqual({ ui: { visibility: ["app"] } });
  });
});
