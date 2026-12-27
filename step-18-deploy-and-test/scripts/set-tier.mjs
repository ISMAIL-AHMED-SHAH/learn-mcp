// Sets which tier a company is on. Only the OWNER does this (the connector role cannot write
// the tenants table), because the tier decides which database the company's queries use.
// Usage: node scripts/set-tier.mjs <companyId> enterprise [--staging|--production]
//        node scripts/set-tier.mjs <companyId> shared     [--staging|--production]
// This does NOT move data. Set the tier of a new company BEFORE it has any data, then seed it:
//        npm run seed -- <companyId> [--staging|--production]     (goes to the company's own database)
import { args, connect } from "./connect.mjs";

const [orgId, tier] = args;
if (!/^[A-Za-z0-9_-]{1,64}$/.test(orgId ?? "") || !["shared", "enterprise"].includes(tier)) {
  throw new Error("Usage: node scripts/set-tier.mjs <companyId> <shared|enterprise> [--staging|--production]");
}
const binding = tier === "enterprise" ? "HYPERDRIVE_ENTERPRISE" : "HYPERDRIVE";
const { client, query } = await connect();
try {
  await query("begin");
  await query("select set_config('app.tenant_id', $1, true)", [orgId]);
  const [{ n }] = await query("select count(*)::int as n from public.orders where org_id = $1", [orgId]);
  if (tier === "enterprise" && n > 0) {
    throw new Error(`${orgId} already has ${n} orders in the shared database. They would be left behind. Close the company data first or pick a new company.`);
  }
  await query(
    `insert into public.tenants (org_id, tier, db_binding) values ($1, $2, $3)
     on conflict (org_id) do update set tier = excluded.tier, db_binding = excluded.db_binding`,
    [orgId, tier, binding],
  );
  await query("commit");
  console.log(`${orgId} is now on the ${tier} tier (${binding}).`);
} catch (e) {
  await query("rollback").catch(() => {});
  throw e;
} finally {
  await client.end();
}
