// Closing a company: its business rows and settings are deleted from the database it lives in.
// Row-level security applies to the owner too (FORCE), so this sets the company the same way
// forTenant does. Call it on ONE owner connection, for the company's own database.
// Closing also means: its tenants row (shared database), its sign-in rows (D1) and its KV
// keys (org:<orgId>:...). scripts/close-company.mjs prints the commands for those.
import type { Query } from "./db";

const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHILD_FIRST = ["stripe_events", "billing_refs", "company_plans", "audit_log", "events", "reports", "policy_passages", "policy_documents", "order_items", "orders", "import_rows", "imports", "products", "categories", "customers", "company_settings", "company_playbooks"] as const;

export async function closeCompanyData(query: Query, orgId: string): Promise<Record<string, number>> {
  if (!ORG_ID.test(orgId)) throw new Error("A company id is 1 to 64 letters, digits, - or _");
  if (orgId === "demo") throw new Error("The demo company is the source of the sample data and cannot be closed");
  const deleted: Record<string, number> = {};
  await query("begin");
  try {
    await query("select set_config('app.tenant_id', $1, true)", [orgId]);
    for (const table of CHILD_FIRST) {
      deleted[table] = (await query(`delete from public.${table} where org_id = $1 returning 1`, [orgId])).length;
    }
    await query("commit");
  } catch (error) {
    await query("rollback");
    throw error;
  }
  return deleted;
}
