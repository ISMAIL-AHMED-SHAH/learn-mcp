// The Neon side of a draft order: checking names and showing current prices. The draft itself is
// in the user's Durable Object (user-state.ts). Every query names the company ($1) AND runs under
// row-level security.
import { ToolError, type Query } from "./db";
import type { Draft, DraftChange } from "./user-state";

const CUSTOMER_SQL = `select name, email from public.customers
where org_id = $1 and lower(email) = lower($2)`;

const PRODUCTS_SQL = `select name, list_price::float8 as list_price from public.products
where org_id = $1 and lower(name) = any($2::text[])`;

const lower = (names: string[]) => names.map((n) => n.toLowerCase());

// Replaces what the user typed with the names in the catalog, so "stapler" and "Stapler" are one
// line. Unknown names are refused here, while the user is still talking about them.
export async function checkNames(query: Query, orgId: string, change: DraftChange): Promise<DraftChange> {
  const unknown: string[] = [];
  let email = change.customer_email;
  if (email !== undefined) {
    const [customer] = await query(CUSTOMER_SQL, [orgId, email]);
    if (customer) email = String(customer.email);
    else unknown.push(`customer "${email}"`);
  }
  const catalog = await query(PRODUCTS_SQL, [orgId, lower(change.items.map((i) => i.product))]);
  const items = change.items.map(({ product, quantity }) => {
    const same = catalog.filter((p) => String(p.name).toLowerCase() === product.toLowerCase());
    const found = same.find((p) => p.name === product) ?? same[0];
    // Quantity 0 takes a line out, which must work even after the product left the catalog.
    if (!found && quantity > 0) unknown.push(`product "${product}"`);
    return { product: found ? String(found.name) : product, quantity };
  });
  if (unknown.length) {
    throw new ToolError(
      `Not found: ${unknown.join(", ")}. The draft was not changed. Use open_order_form to see the customers and products, or find_products to search.`,
    );
  }
  const twice = items.find((item, n) => items.findIndex((i) => i.product === item.product) !== n);
  if (twice) throw new ToolError(`"${twice.product}" is listed twice. Give one line with the whole quantity. The draft was not changed.`);
  return { ...change, customer_email: email, items };
}

// The draft with today's catalog prices, and everything that still stops it from being submitted.
export async function describeDraft(query: Query, orgId: string, draft: Draft) {
  const problems: string[] = [];
  let customer: string | null = null;
  if (!draft.customer_email) problems.push("No customer yet.");
  else {
    const [row] = await query(CUSTOMER_SQL, [orgId, draft.customer_email]);
    if (row) customer = String(row.name);
    else problems.push(`Customer ${draft.customer_email} no longer exists.`);
  }
  if (draft.items.length === 0) problems.push("No products yet.");
  const catalog = await query(PRODUCTS_SQL, [orgId, lower(draft.items.map((i) => i.product))]);
  const items = draft.items.map((item) => {
    const found = catalog.find((p) => p.name === item.product);
    if (!found) problems.push(`Product "${item.product}" is no longer in the catalog.`);
    return { ...item, unit_price: found ? Number(found.list_price) : null };
  });
  const total = Math.round(items.reduce((sum, i) => sum + i.quantity * (i.unit_price ?? 0), 0) * 100) / 100;
  return { customer, customer_email: draft.customer_email, order_date: draft.order_date, items, total, problems };
}
