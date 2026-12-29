// Loads the sample data into one company. It REPLACES what the company has, so a company that has data needs --replace.
//   npm run seed -- <companyId> grocery|hardware [--replace] [--staging|--production]
// The company's ID: node scripts/companies.mjs staging|production
import { SAMPLES, seedCompany } from "../src/seed.ts";
import { args, connect } from "./connect.mjs";

const [orgId, sample, replace] = args;
if (!orgId || !Object.hasOwn(SAMPLES, sample ?? "") || (replace && replace !== "--replace")) throw new Error("Usage: npm run seed -- <companyId> grocery|hardware [--replace] [--staging|--production]");
const { client, query } = await connect();
try {
  await query("begin read only");
  await query("select set_config('app.tenant_id', $1, true)", [orgId]);
  const [{ n }] = await query("select count(*)::int as n from public.products where org_id = $1", [orgId]);
  await query("commit");
  if (n > 0 && !replace) throw new Error(`${orgId} has ${n} products already. Nothing was changed. Add --replace to delete its stock, orders and suppliers and load the sample again.`);
  console.log(`loaded ${sample} into ${orgId}:`, await seedCompany(query, orgId, sample));
} finally {
  await client.end();
}
