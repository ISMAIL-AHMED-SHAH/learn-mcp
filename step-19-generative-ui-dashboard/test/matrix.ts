// The data matrix: act as one company against every tool and try to see another company.
// By default: company B (shared) against company A (shared). Step 7 also runs it across
// databases: a shared company against a dedicated one, and the other way round.
//
// Non-interference: record everything B can read, then change company A's data heavily.
// If anything of A's reaches B (a name, a total, a count), B's answers change.
import { expect } from "vitest";
import type { Query } from "../src/db";
import { callTool, carol, type Claims } from "./helpers";
import { asCompany } from "./helpers.db";

export const A = "test-a";
export const B = "test-b";
export const MARKER = "ONLY-A";

async function everyRead(actor: Claims): Promise<Record<string, unknown>> {
  const calls: [string, Record<string, unknown>][] = [
    ["get_company_playbook", {}],
    ["view_draft", {}],
    ["list_recent_events", { limit: 50 }],
    ["list_orders", { limit: 50 }],
    ["list_orders", { customer: "a", product: "a", limit: 50 }],
    ["list_orders", { customer: MARKER }],
    ["list_orders", { product: MARKER }],
    ["open_order_form", {}],
    ["open_order_form", { customer_email: "new@only-a.example", items: [{ product: `Secret Gadget ${MARKER}`, quantity: 1 }] }],
    ["get_sales_summary", { group_by: "month", limit: 24 }],
    ["get_sales_summary", { group_by: "product", limit: 24 }],
    ["get_sales_summary", { group_by: "customer", limit: 24 }],
    ["get_sales_summary", { group_by: "city", limit: 24 }],
    ["get_sales_summary", { group_by: "category", limit: 24 }],
    // Every block of the dashboard. The company has no import and no report of its own here: test/dashboard.spec.ts has those.
    ["show_dashboard", { blocks: ["kpis", "trend", "ranking_by_product", "ranking_by_customer"], from_date: "2026-01-01", to_date: "2026-12-31" }],
    ["show_dashboard", { blocks: ["orders", "ranking_by_city", "ranking_by_category", "draft"], from_date: "2026-07-01", to_date: "2026-09-30" }],
    ["show_dashboard", { blocks: ["import", "report"] }],
    ...[
      "average_order_value", "repeat_customers", "slowest_products", "price_changes",
    ].map((question): [string, Record<string, unknown>] => ["answer_business_question", { question, limit: 20 }]),
  ];
  const results: Record<string, unknown> = {};
  for (const [name, args] of calls) {
    const r = await callTool(actor, name, args);
    expect(r.isError, `${name} ${JSON.stringify(args)}`).toBeFalsy();
    // B must get its OWN data back. Without this, a query that sees nothing (for example one
    // run outside forTenant) would "not change" when A changes, and pass.
    if (args.customer !== MARKER && args.product !== MARKER) {
      const data = r.structuredContent as Record<string, unknown>;
      const lists = ["orders", "rows", "customers", "products"].filter((k) => k in data);
      for (const k of lists) expect((data[k] as unknown[]).length, `${name} ${JSON.stringify(args)}: ${k}`).toBeGreaterThan(0);
    }
    results[`${name} ${JSON.stringify(args)}`] = r.structuredContent;
  }
  return results;
}

// "A" here is the victim company, whatever its name and whichever database it lives in.
async function poisonCompany(query: Query, A: string) {
  const run = (sql: string) => asCompany(query, A, sql);
  await run(`update public.customers set name = name || ' ${MARKER}', city = '${MARKER}' where org_id = '${A}'`);
  await run(`update public.products set name = name || ' ${MARKER}', list_price = list_price * 3 where org_id = '${A}'`);
  await run(`update public.categories set name = name || ' ${MARKER}' where org_id = '${A}'`);
  await run(`update public.order_items set quantity = quantity * 7, unit_price = unit_price * 5 where org_id = '${A}'`);
  await run(`insert into public.products (org_id, id, category_id, name, list_price)
             values ('${A}', 900, 1, 'Secret Gadget ${MARKER}', 123456)`);
  await run(`insert into public.company_playbooks (org_id, monthly_revenue_target, product_terms) values ('${A}', 987654, '{${MARKER}}')
             on conflict (org_id) do update set monthly_revenue_target = 987654, product_terms = '{${MARKER}}'`);
  await run(`insert into public.events (org_id, seq, name, data)
             select '${A}', coalesce(max(seq), 0) + 1, 'order.created', '{"order_id": 900900, "customer_name": "${MARKER}"}' from public.events where org_id = '${A}'
             on conflict do nothing`);
  // New rows in every table, so that counts change too, not only names and totals.
  await run(`insert into public.categories (org_id, id, name) values ('${A}', 900, 'Category ${MARKER}')`);
  await run(`insert into public.customers (org_id, id, name, email, city)
             values ('${A}', 900, 'Customer ${MARKER}', 'new@only-a.example', '${MARKER}')`);
  await run(`insert into public.orders (org_id, id, customer_id, order_date)
             select '${A}', 5000 + n, 900, date '2026-01-01' + n * 30 from generate_series(0, 11) as n`);
  await run(`insert into public.order_items (org_id, order_id, product_id, quantity, unit_price)
             select '${A}', id, 900, 2, 123456 from public.orders where org_id = '${A}'`);
}

// query: an OWNER connection to the database the VICTIM company lives in.
export async function runToolMatrix(query: Query, who: { actor?: Claims; victim?: string } = {}) {
  const actor = who.actor ?? carol;
  const A = who.victim ?? "test-a";
  // The draft tools read customers and products too, so the actor has a draft while the other company changes.
  const drafted = await callTool(actor, "add_to_draft", {
    customer_email: "ayesha.khan@example.com", items: [{ product: "Stapler", quantity: 2 }],
  });
  expect(drafted.structuredContent!.problems).toEqual([]);
  const before = await everyRead(actor);
  // B really does see its own data, so "nothing changed" is not an empty comparison.
  expect((before['list_orders {"limit":50}'] as { matching_orders: number }).matching_orders).toBe(250);
  await poisonCompany(query, A);
  const after = await everyRead(actor);
  for (const key of Object.keys(before)) expect(after[key], key).toEqual(before[key]);
  // The only place the marker may appear is in the filter echo, never in B's rows.
  expect((after[`list_orders {"customer":"${MARKER}"}`] as { orders: unknown[] }).orders).toEqual([]);
  expect((after[`list_orders {"product":"${MARKER}"}`] as { orders: unknown[] }).orders).toEqual([]);

  // Writing: A's names are "not found" for B, in the same words as names nobody has.
  const order = (customer_email: string, product: string) =>
    callTool(actor, "create_order", { customer_email, items: [{ product, quantity: 1 }] });
  const email = "ayesha.khan@example.com";
  const theirs = await order(email, `Secret Gadget ${MARKER}`);
  const nobodys = await order(email, "No Such Thing");
  expect(theirs.isError).toBe(true);
  expect(theirs.content[0].text).toBe(nobodys.content[0].text.replace("No Such Thing", `Secret Gadget ${MARKER}`));
  await asCompany(query, A, `insert into public.customers (org_id, id, name, email, city)
    values ('${A}', 901, 'A Buyer', 'buyer@only-a.example', 'x')`);
  expect((await order("buyer@only-a.example", "Stapler")).isError).toBe(true);
  // The same for a draft, one name at a time, so that each query is tested on its own.
  for (const change of [{ customer_email: "buyer@only-a.example" }, { items: [{ product: `Secret Gadget ${MARKER}`, quantity: 1 }] }]) {
    const r = await callTool(actor, "add_to_draft", change);
    expect(r.isError, JSON.stringify(change)).toBe(true);
    expect(r.content[0].text).toContain("Not found");
  }
}
