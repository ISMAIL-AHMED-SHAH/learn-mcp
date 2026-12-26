// Copies the demo company's sales data into another company, so that a signed-in account
// sees it. Ids are copied as they are, which is fine because every key starts with org_id.
// Row-level security applies to the owner too (FORCE), so this sets the company the same
// way forTenant does. Call these on ONE connection: they use a transaction.
import type { Query } from "./db";

export const DEMO_ORG = "demo";

const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHILD_FIRST = ["order_items", "orders", "products", "categories", "customers"] as const;
// Imports belong to the orders they made, and reports add those orders up, so both go when the orders are
// replaced. Nothing is copied.
const MADE_FROM_ORDERS = ["import_rows", "imports", "reports"] as const;
const COLUMNS = {
  customers: "id, name, email, city",
  categories: "id, name",
  products: "id, category_id, name, list_price, description, description_embedding, description_model",
  orders: "id, customer_id, order_date",
  order_items: "order_id, product_id, quantity, unit_price",
} as const;

function check(orgId: string): void {
  if (!ORG_ID.test(orgId)) throw new Error("A company id is 1 to 64 letters, digits, - or _");
  if (orgId === DEMO_ORG) throw new Error("The demo company is the source and cannot be changed");
}

const actAs = (query: Query, orgId: string) =>
  query("select set_config('app.tenant_id', $1, true)", [orgId]);

async function transaction<T>(query: Query, fn: () => Promise<T>): Promise<T> {
  await query("begin");
  try {
    const result = await fn();
    await query("commit");
    return result;
  } catch (error) {
    await query("rollback");
    throw error;
  }
}

async function deleteRows(query: Query, orgId: string): Promise<void> {
  await actAs(query, orgId);
  for (const t of [...CHILD_FIRST, ...MADE_FROM_ORDERS]) await query(`delete from public.${t} where org_id = $1`, [orgId]);
}

export async function removeCompany(query: Query, orgId: string): Promise<void> {
  check(orgId);
  await transaction(query, () => deleteRows(query, orgId));
}

// Running it again replaces the company's rows with a fresh copy of the demo data.
export async function seedCompany(query: Query, orgId: string): Promise<Record<string, number>> {
  check(orgId);
  return transaction(query, async () => {
    // Read the demo rows while acting as "demo", then write them while acting as the company.
    await actAs(query, DEMO_ORG);
    const demo: [string, string, string][] = [];
    for (const table of [...CHILD_FIRST].reverse()) {
      const [row] = await query(
        `select coalesce(json_agg(t), '[]')::text as rows
         from (select ${COLUMNS[table]} from public.${table} where org_id = $1) t`,
        [DEMO_ORG],
      );
      demo.push([table, COLUMNS[table], String(row.rows)]);
    }
    await deleteRows(query, orgId);
    const counts: Record<string, number> = {};
    for (const [table, columns, rows] of demo) {
      const inserted = await query(
        `insert into public.${table} (org_id, ${columns})
         select $1::text, ${columns} from json_populate_recordset(null::public.${table}, $2::json)
         returning 1`,
        [orgId, rows],
      );
      counts[table] = inserted.length;
    }
    return counts;
  });
}
