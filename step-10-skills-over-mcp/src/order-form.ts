// What the order form needs: this company's customers and catalog, and any values the user
// already mentioned. Both queries name the company ($1) AND run under row-level security.
import type { Query } from "./db";

export const FORM_LIST_LIMIT = 200;

// Rows the user asked for come first, so they are in the list even when it is cut off.
const CUSTOMERS_SQL = `select name, email from public.customers
where org_id = $1
order by (lower(email) = lower($2::text)) is true desc, name, email
limit $3`;

const PRODUCTS_SQL = `select name, list_price::float8 as list_price from public.products
where org_id = $1
order by (lower(name) = any($2::text[])) desc, name
limit $3`;

export type FormRequest = {
  customer_email?: string;
  items: { product: string; quantity: number }[];
};

export async function orderFormData(query: Query, orgId: string, asked: FormRequest) {
  const wanted = asked.items.map((i) => i.product.toLowerCase());
  const customers = (await query(CUSTOMERS_SQL, [orgId, asked.customer_email ?? null, FORM_LIST_LIMIT + 1])) as {
    name: string;
    email: string;
  }[];
  const products = (await query(PRODUCTS_SQL, [orgId, wanted, FORM_LIST_LIMIT + 1])) as {
    name: string;
    list_price: number;
  }[];

  const notFound: string[] = [];
  const email = asked.customer_email?.toLowerCase();
  const customer = email ? customers.find((c) => c.email.toLowerCase() === email) : undefined;
  if (asked.customer_email && !customer) notFound.push(asked.customer_email);

  const items: { product: string; quantity: number }[] = [];
  for (const item of asked.items) {
    const product = products.find((p) => p.name.toLowerCase() === item.product.toLowerCase());
    const same = items.find((i) => i.product === product?.name);
    if (!product) notFound.push(item.product);
    else if (same) same.quantity = Math.min(1000, same.quantity + item.quantity); // one line per product
    else items.push({ product: product.name, quantity: item.quantity });
  }

  return {
    customers: customers.slice(0, FORM_LIST_LIMIT),
    products: products.slice(0, FORM_LIST_LIMIT),
    truncated: customers.length > FORM_LIST_LIMIT || products.length > FORM_LIST_LIMIT,
    prefill: { customer_email: customer?.email ?? null, items },
    not_found: notFound,
  };
}
