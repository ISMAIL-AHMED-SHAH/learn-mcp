// The limit seen through the tools: every tool that writes is covered, and nothing else is blocked.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, it } from "vitest";
import { removeCompany, seedCompany } from "../src/seed";
import { userStateOf } from "../src/tenant";
import { FORM_PASS } from "../src/order-tools";
import { LIMITS, WRITES_PER_MINUTE } from "../src/user-state";
import { alice, bob, call, callTool, setupAuthDb } from "./helpers";
import { asCompany, openDb, ownerUrl } from "./helpers.db";

const items = [{ product: "MILK-1", quantity: 1 }];
// Valid input for every tool that writes. A new write tool must be added here.
const WRITES: Record<string, Record<string, unknown>> = {
  add_to_draft: { items },
  clear_draft: {},
  submit_draft: {},
  save_reorder_form: { form_pass: "x", supplier: "Indus Dairy", items: [{ sku: "MILK-1", quantity: 1 }] },
  record_stock_movement: { product: "MILK-1", reason: "damaged", quantity: 1 },
  mark_order_sent: { order_no: 6 },
  receive_delivery: { order_no: 5 },
  approve_purchase_order: { order_no: 7 },
  cancel_purchase_order: { order_no: 7, reason: "test" },
  save_product: { sku: "MILK-1", reorder_point: 1 },
  save_supplier: { name: "Indus Dairy", note: "x" },
  update_company_settings: { currency: "EUR" },
  update_company_playbook: { cover_days: 1 },
  invite_member: { email: "new@example.com" },
  remove_member: { email: "u-dave@example.com" },
};

let owner: Awaited<ReturnType<typeof openDb>>;
beforeAll(async () => {
  await setupAuthDb();
  owner = await openDb(ownerUrl());
  await seedCompany(owner.query, "test-a");
});
afterAll(() => removeCompany(owner.query, "test-a"));

const useUp = async () => {
  const state = userStateOf(env, { orgId: alice.org_id, userId: alice.sub });
  for (let i = 0; i < WRITES_PER_MINUTE; i++) await state.countWrite();
};

it("every tool that is not read-only checks the limit first", async () => {
  const { body } = await call(alice, "tools/list", {});
  const tools = body.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[];
  const writers = tools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name);
  expect(writers.sort()).toEqual(Object.keys(WRITES).sort());
  await useUp();
  for (const [name, args] of Object.entries(WRITES)) {
    const r = await callTool(alice, name, args);
    expect(r.isError, name).toBe(true);
    expect(r.content[0].text, name).toMatch(/^Rate limit reached.*changed nothing\. Wait \d+ seconds \(until 20.*Z\)/);
  }
});

it("reading still works, and so does everyone else", async () => {
  await useUp();
  expect((await callTool(alice, "view_draft")).isError).toBeFalsy();
  expect((await callTool(alice, "show_stock", { limit: 1 })).isError).toBeFalsy();
  expect((await callTool(bob, "add_to_draft", { items })).isError).toBeFalsy();
});

const countOrders = async () =>
  Number((await asCompany(owner.query, "test-a", "select count(*)::int as n from public.purchase_orders where org_id = 'test-a'"))[0].n);

it("30 simultaneous saves store exactly 20 orders", async () => {
  // From 30 open forms, because each of those saves is one call. submit_draft takes two: ask, then save.
  const passes = await Promise.all(Array.from({ length: 30 }, async () => (await callTool(alice, "open_reorder_form"))._meta![FORM_PASS]));
  const before = await countOrders();
  const results = await Promise.all(passes.map((form_pass) => callTool(alice, "save_reorder_form", { ...WRITES.save_reorder_form, form_pass })));
  expect(results.filter((r) => !r.isError)).toHaveLength(WRITES_PER_MINUTE);
  expect(await countOrders()).toBe(before + WRITES_PER_MINUTE);
});

it("reads have their own limit, per person", async () => {
  const state = userStateOf(env, { orgId: alice.org_id, userId: alice.sub });
  for (let i = 0; i < LIMITS.reads; i++) await state.countCall("reads");
  expect((await callTool(alice, "view_draft")).content[0].text).toMatch(/^Rate limit reached: each user can make at most 120 reads/);
  expect((await callTool(alice, "add_to_draft", { items })).isError).toBeFalsy();
  expect((await callTool(bob, "view_draft")).isError).toBeFalsy();
});
