// Closes a company: deletes its business rows and settings from the database it lives in, and
// its routing row. DESTRUCTIVE, so it needs the word --really-close.
// Usage: node scripts/close-company.mjs <companyId> --really-close [--production]
// A company's data is in more than one place. This script covers Neon; it then prints the
// commands for the rest (sign-in rows in D1, cached settings in KV), which YOU run.
import { closeCompanyData } from "../src/company-life.ts";
import { args, connect, databaseFor } from "./connect.mjs";

const [orgId, confirm] = args;
if (!orgId || confirm !== "--really-close") {
  throw new Error("Usage: node scripts/close-company.mjs <companyId> --really-close [--production]");
}
const database = await databaseFor(orgId);
// The plans are in the shared database for every company. A subscription in Stripe goes on after its company is gone
// here, and nobody would see it any more. So it has to be cancelled first.
const shared = await connect();
const asCompany = async (sql) => {
  await shared.query("begin");
  await shared.query("select set_config('app.tenant_id', $1, true)", [orgId]);
  const rows = await shared.query(sql, [orgId]);
  await shared.query("commit");
  return rows;
};
const [paid] = await asCompany("select plan from public.company_plans where org_id = $1 and plan <> 'free'");
if (paid) {
  await shared.client.end();
  throw new Error(`${orgId} still has the ${paid.plan} plan. Cancel its subscription in Stripe first (Customers, "Company ${orgId}", Cancel subscription, Immediately). The webhook then sets it to free.`);
}
const own = await connect(database);
try {
  console.log("deleted from its database:", await closeCompanyData(own.query, orgId));
} finally {
  await own.client.end();
}
try {
  // For a company with a database of its own, these are not in the database that was just emptied.
  for (const table of ["stripe_events", "billing_refs", "company_plans", "tenants"]) await asCompany(`delete from public.${table} where org_id = $1`);
} finally {
  await shared.client.end();
}
console.log(`
Still to do by hand for ${orgId}:
  1. Sign-in rows (D1): npx cf d1 raw <your-auth-database-id> --sql "delete from invitation where organizationId = '${orgId}'; delete from member where organizationId = '${orgId}'; delete from organization where id = '${orgId}'"
  2. Cached settings (KV): npx cf kv keys delete "org:${orgId}:settings" --namespace-id <SETTINGS_CACHE id>
  3. Nothing for draft orders and rate limits: each user's object empties itself within a day. The count of units goes early next month.
  4. Write down when and why the company was closed.`);
