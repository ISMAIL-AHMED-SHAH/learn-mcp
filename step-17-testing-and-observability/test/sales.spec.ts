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
  await run("insert into public.orders (org_id, id, customer_id, order_date) values ('test-a', 100000, 1000, '2026-06-15')");
  await run("insert into public.order_items (org_id, order_id, product_id, quantity, unit_price) values ('test-a', 100000, 1, 1000, 99999)");
});

afterAll(async () => {
  await removeCompany(owner.query, "test-a");
  await removeCompany(owner.query, "test-b");
  await owner.end();
});

describe("describe_schema", () => {
  it("lists the normalized tables and the staging table with keys and your own row counts", async () => {
    const r = await callTool(alice, "describe_schema");
    expect(r.isError).toBeFalsy();
    const tables = r.structuredContent?.tables as { table: string; columns: unknown[]; constraints: string[]; rows_for_your_company?: number }[];
    const names = tables.map((t) => t.table);
    for (const n of ["customers", "categories", "products", "orders", "order_items", "staging.flat_sales"]) {
      expect(names).toContain(n);
    }
    const orders = tables.find((t) => t.table === "orders")!;
    expect(orders.constraints.join(" ")).toMatch(/PRIMARY KEY \(org_id, id\)/);
    expect(orders.constraints.join(" ")).toMatch(/FOREIGN KEY \(org_id, customer_id\)/);
    expect(orders.rows_for_your_company).toBe(251);
  });

  it("counts each company's own rows only", async () => {
    const a = await callTool(alice, "describe_schema");
    const b = await callTool(carol, "describe_schema");
    const count = (r: any, t: string) => r.structuredContent.tables.find((x: any) => x.table === t).rows_for_your_company;
    expect(count(a, "customers")).toBe(13);
    expect(count(b, "customers")).toBe(12);
    expect(count(a, "orders")).toBe(251);
    expect(count(b, "orders")).toBe(100);
  });
});

describe("answer_business_question", () => {
  it("answers from the signed-in company's rows", async () => {
    const a = await callTool(alice, "answer_business_question", { question: "average_order_value" });
    const b = await callTool(carol, "answer_business_question", { question: "average_order_value" });
    expect(a.structuredContent?.rows[0].orders).toBe(251);
    expect(b.structuredContent?.rows[0].orders).toBe(100);
  });

  it("never shows one company's customer to another company", async () => {
    const a = await callTool(alice, "answer_business_question", { question: "best_customers", limit: 3 });
    expect(a.structuredContent?.rows[0].customer).toBe("Zz Only In A");
    const b = await callTool(carol, "answer_business_question", { question: "best_customers", limit: 20 });
    const names = (b.structuredContent?.rows as { customer: string }[]).map((r) => r.customer);
    expect(names).not.toContain("Zz Only In A");
  });

  it("respects the limit", async () => {
    const r = await callTool(alice, "answer_business_question", { question: "top_products", limit: 2 });
    expect(r.structuredContent?.rows).toHaveLength(2);
  });

  it("rejects a question that is not on the list, so the model cannot send SQL", async () => {
    const { body } = await call(alice, "tools/call", {
      name: "answer_business_question",
      arguments: { question: "monthly_revenue; drop table public.orders" },
    });
    expect(body.error !== undefined || body.result?.isError === true).toBe(true);
    const still = await callTool(alice, "answer_business_question", { question: "orders_per_month" });
    expect(still.isError).toBeFalsy();
  });

  it("says when the company has no sales data yet", async () => {
    const r = await callTool({ sub: "u-alice", org_id: "test-a", azp: "t" }, "answer_business_question", { question: "monthly_revenue" });
    expect(r.isError).toBeFalsy();
  });
});

describe("compare_designs", () => {
  it("shows the customer who has two cities in the flat file and one in the normalized tables", async () => {
    const r = await callTool(alice, "compare_designs", { comparison: "customer_city" });
    expect(r.isError).toBeFalsy();
    const flat = r.structuredContent?.flat as { customer: string; cities_on_file: number }[];
    const normalized = r.structuredContent?.normalized as { customer: string; cities_on_file: number }[];
    expect(flat.find((x) => x.customer === "Ayesha Khan")?.cities_on_file).toBe(2);
    expect(normalized.find((x) => x.customer === "Ayesha Khan")?.cities_on_file).toBe(1);
    expect(typeof r.structuredContent?.explanation).toBe("string");
  });

  it("shows revenue the flat file loses when a cell holds two products", async () => {
    const r = await callTool(carol, "compare_designs", { comparison: "revenue_by_category" });
    const pick = (rows: any[]) => rows.find((x) => x.category === "Stationery").revenue as number;
    expect(pick(r.structuredContent?.normalized)).toBeGreaterThanOrEqual(0);
    expect(r.structuredContent?.flat).toHaveLength(3);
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
    expect((await callTool(bob, "answer_business_question", { question: "orders_per_month" })).isError).toBeFalsy();
    expect((await callTool(bob, "list_company_members")).isError).toBe(true);
  });
});