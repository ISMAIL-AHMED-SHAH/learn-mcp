// The limit seen through the tools: every tool that writes is covered, and nothing else is blocked.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, expect, it } from "vitest";
import { removeCompany, seedCompany } from "../src/seed";
import { userStateOf } from "../src/tenant";
import { WRITES_PER_MINUTE } from "../src/user-state";
import { alice, bob, call, callTool, setupAuthDb } from "./helpers";
import { asCompany, openDb, ownerUrl } from "./helpers.db";

const email = "ayesha.khan@example.com";
const items = [{ product: "Stapler", quantity: 1 }];
// Valid input for every tool that writes. A new write tool must be added here.
const WRITES: Record<string, Record<string, unknown>> = {
  create_order: { customer_email: email, items },
  update_company_settings: { currency: "EUR" },
  invite_member: { email: "new@example.com" },
  remove_member: { email: "u-dave@example.com" },
  add_policy_document: { name: "x.md", content: "1. A rule." },
  update_company_playbook: { monthly_revenue_target: 1 },
  add_to_draft: { items },
  clear_draft: {},
  submit_draft: {},
  bulk_import_orders: { csv: "customer_email,order_date,product,quantity\nayesha.khan@example.com,2025-01-05,Stapler,1" },
  start_sales_report: { year: 2025 },
  generate_sales_report: { from_date: "2025-01-01", to_date: "2025-12-31" },
  approve_report: { report_id: "00000000-0000-4000-8000-000000000000" },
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
  expect((await callTool(alice, "list_orders", { limit: 1 })).isError).toBeFalsy();
  expect((await callTool(bob, "add_to_draft", { items })).isError).toBeFalsy();
});

it("30 simultaneous create_order calls save exactly 20 orders", async () => {
  const count = async () =>
    Number((await asCompany(owner.query, "test-a", "select count(*)::int as n from public.orders where org_id = 'test-a'"))[0].n);
  const before = await count();
  const results = await Promise.all(Array.from({ length: 30 }, () => callTool(alice, "create_order", WRITES.create_order)));
  expect(results.filter((r) => !r.isError)).toHaveLength(WRITES_PER_MINUTE);
  expect(await count()).toBe(before + WRITES_PER_MINUTE);
});
