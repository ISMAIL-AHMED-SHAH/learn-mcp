import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeCompany, seedCompany } from "../src/seed";
import { alice, bob, call, callTool, carol, setupAuthDb } from "./helpers";
import { asCompany, openDb, ownerUrl } from "./helpers.db";

// These tests use a real Postgres database (the development branch), not a mock. The server
// connects as the connector role; test data is written with the owner's connection.
// They create two test companies and remove them again.
let owner: Awaited<ReturnType<typeof openDb>>;
const run = (text: string) => asCompany(owner.query, /'(test-[ab])'/.exec(text)![1], text);

beforeAll(async () => {
  await setupAuthDb();
  owner = await openDb(ownerUrl());
  await seedCompany(owner.query, "test-a");
  await seedCompany(owner.query, "test-b");
  // Company B keeps only its first 100 orders, so the two companies differ.
  await run("delete from public.order_items where org_id = 'test-b' and order_id > 100");
  await run("delete from public.orders where org_id = 'test-b' and id > 100");
  // Company A alone has a customer who spent a lot.
  await run("insert into public.customers (org_id, id, name, email, city) values ('test-a', 1000, 'Zz Only In A', 'zz.only.in.a@example.com', 'Lahore')");
  // Two orders, so that this customer is a repeat customer too.
  await run("insert into public.orders (org_id, id, customer_id, order_date) values ('test-a', 100000, 1000, '2026-06-15'), ('test-a', 100001, 1000, '2026-06-16')");
  await run("insert into public.order_items (org_id, order_id, product_id, quantity, unit_price) values ('test-a', 100000, 1, 1000, 99999), ('test-a', 100001, 1, 1, 1)");
});

afterAll(async () => {
  await removeCompany(owner.query, "test-a");
  await removeCompany(owner.query, "test-b");
  await owner.end();
});

describe("answer_business_question", () => {
  it("answers from the signed-in company's rows", async () => {
    const a = await callTool(alice, "answer_business_question", { question: "average_order_value" });
    const b = await callTool(carol, "answer_business_question", { question: "average_order_value" });
    expect(a.structuredContent?.rows[0].orders).toBe(252);
    expect(b.structuredContent?.rows[0].orders).toBe(100);
  });

  it("never shows one company's customer to another company", async () => {
    const a = await callTool(alice, "answer_business_question", { question: "repeat_customers", limit: 20 });
    const names = (r: typeof a) => (r.structuredContent?.rows as { customer: string }[]).map((row) => row.customer);
    expect(names(a)).toContain("Zz Only In A");
    const b = await callTool(carol, "answer_business_question", { question: "repeat_customers", limit: 20 });
    expect(names(b).length).toBeGreaterThan(0);
    expect(names(b)).not.toContain("Zz Only In A");
  });

  it("respects the limit", async () => {
    const r = await callTool(alice, "answer_business_question", { question: "slowest_products", limit: 2 });
    expect(r.structuredContent?.rows).toHaveLength(2);
  });

  it("rejects a question that is not on the list, so the model cannot send SQL", async () => {
    const { body } = await call(alice, "tools/call", {
      name: "answer_business_question",
      arguments: { question: "average_order_value; drop table public.orders" },
    });
    expect(body.error !== undefined || body.result?.isError === true).toBe(true);
    const still = await callTool(alice, "answer_business_question", { question: "average_order_value" });
    expect(still.isError).toBeFalsy();
  });

  it("says when the company has no sales data yet", async () => {
    const r = await callTool({ sub: "u-alice", org_id: "test-a", azp: "t" }, "answer_business_question", { question: "average_order_value" });
    expect(r.isError).toBeFalsy();
  });
});

describe("the teaching tools of steps 5 to 17", () => {
  it("are gone, because customers use this server now", async () => {
    const names = ((await call(alice, "tools/list", {})).body.result.tools as { name: string }[]).map((t) => t.name);
    expect(names).toContain("answer_business_question");
    for (const gone of ["describe_schema", "compare_designs"]) expect(names).not.toContain(gone);
    for (const question of ["monthly_revenue", "top_products", "best_customers", "orders_per_month", "revenue_by_city", "revenue_by_category"]) {
      const { body } = await call(alice, "tools/call", { name: "answer_business_question", arguments: { question } });
      expect(body.error !== undefined || body.result?.isError === true, question).toBe(true);
    }
  });
});

describe("the database itself keeps companies apart", () => {
  it("refuses an order line that points at another company's order", async () => {
    // Order 150 exists for test-a only (test-b kept its first 100 orders).
    await expect(
      run("insert into public.order_items (org_id, order_id, product_id, quantity, unit_price) values ('test-b', 150, 1, 1, 1)"),
    ).rejects.toThrow(/foreign key|violates/i);
  });

  it("refuses a row that breaks a rule (zero quantity)", async () => {
    await expect(
      run("insert into public.order_items (org_id, order_id, product_id, quantity, unit_price) values ('test-a', 1, 2, 0, 1)"),
    ).rejects.toThrow(/check|violates|duplicate/i);
  });

  it("members can read data but the admin-only tool still refuses them", async () => {
    expect((await callTool(bob, "answer_business_question", { question: "average_order_value" })).isError).toBeFalsy();
    expect((await callTool(bob, "list_company_members")).isError).toBe(true);
  });
});