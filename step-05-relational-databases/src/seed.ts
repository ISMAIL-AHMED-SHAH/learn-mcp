// Copies the demo company's sales data into another company, so that a signed-in account
// sees it. Ids are copied as they are, which is fine because every key starts with org_id.
// The copy is ONE statement, so it either completes or changes nothing.

export const DEMO_ORG = "demo";
export type Query = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHILD_FIRST = ["order_items", "orders", "products", "categories", "customers"] as const;

function check(orgId: string): void {
  if (!ORG_ID.test(orgId)) throw new Error("A company id is 1 to 64 letters, digits, - or _");
  if (orgId === DEMO_ORG) throw new Error("The demo company is the source and cannot be changed");
}

export async function removeCompany(query: Query, orgId: string): Promise<void> {
  check(orgId);
  for (const t of CHILD_FIRST) await query(`delete from public.${t} where org_id = $1`, [orgId]);
}

const SEED_SQL = `with
c as (insert into public.customers (org_id, id, name, email, city)
      select $1::text, id, name, email, city from public.customers where org_id = $2 returning 1),
k as (insert into public.categories (org_id, id, name)
      select $1::text, id, name from public.categories where org_id = $2 returning 1),
p as (insert into public.products (org_id, id, category_id, name, list_price)
      select $1::text, id, category_id, name, list_price from public.products where org_id = $2 returning 1),
o as (insert into public.orders (org_id, id, customer_id, order_date)
      select $1::text, id, customer_id, order_date from public.orders where org_id = $2 returning 1),
i as (insert into public.order_items (org_id, order_id, product_id, quantity, unit_price)
      select $1::text, order_id, product_id, quantity, unit_price from public.order_items where org_id = $2 returning 1)
select (select count(*) from c)::int as customers, (select count(*) from k)::int as categories,
       (select count(*) from p)::int as products, (select count(*) from o)::int as orders,
       (select count(*) from i)::int as order_items`;

// Running it again replaces the company's rows with a fresh copy of the demo data.
export async function seedCompany(query: Query, orgId: string): Promise<Record<string, unknown>> {
  check(orgId);
  await removeCompany(query, orgId);
  const rows = await query(SEED_SQL, [orgId, DEMO_ORG]);
  return rows[0] ?? {};
}