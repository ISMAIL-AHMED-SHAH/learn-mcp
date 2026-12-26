// Closes a company: deletes its business rows and settings from the database it lives in, and
// its routing row. DESTRUCTIVE, so it needs the word --really-close.
// Usage: node scripts/close-company.mjs <companyId> --really-close [--staging|--production]
// A company's data is in more than one place. This script covers Neon; it then prints the
// commands for the rest (sign-in rows in D1, cached settings in KV), which YOU run.
import { closeCompanyData } from "../src/company-life.ts";
import { args, connect, databaseFor } from "./connect.mjs";

const [orgId, confirm] = args;
if (!orgId || confirm !== "--really-close") {
  throw new Error("Usage: node scripts/close-company.mjs <companyId> --really-close [--staging|--production]");
}
const database = await databaseFor(orgId);
const own = await connect(database);
try {
  console.log("deleted from its database:", await closeCompanyData(own.query, orgId));
} finally {
  await own.client.end();
}
const shared = await connect();
try {
  await shared.query("begin");
  await shared.query("select set_config('app.tenant_id', $1, true)", [orgId]);
  await shared.query("delete from public.tenants where org_id = $1", [orgId]);
  await shared.query("commit");
} finally {
  await shared.client.end();
}
console.log(`
Still to do by hand for ${orgId}:
  1. Sign-in rows (D1): npx cf d1 raw <your-auth-database-id> --sql "delete from invitation where organizationId = '${orgId}'; delete from member where organizationId = '${orgId}'; delete from organization where id = '${orgId}'"
  2. Cached settings (KV): npx cf kv keys delete "org:${orgId}:settings" --namespace-id <SETTINGS_CACHE id>
  3. Nothing for draft orders and rate limits: each user's object empties itself within a day.
  4. Write down when and why the company was closed.`);
