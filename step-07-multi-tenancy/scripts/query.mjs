// Runs one SQL statement as one company and prints the rows. For looking around, not for tools.
// It goes to the database the company lives in, so this shows which database that is:
//   node scripts/query.mjs <companyId> "select current_database(), count(*) from orders"
import { args, connect, databaseFor } from "./connect.mjs";

const [orgId, sql] = args;
if (!orgId || !sql) throw new Error('Usage: node scripts/query.mjs <companyId> "<sql>"');
const { client, query } = await connect(await databaseFor(orgId));
try {
  await query("begin read only");
  await query("select set_config('app.tenant_id', $1, true)", [orgId]);
  console.table(await query(sql));
  await query("commit");
} finally {
  await client.end();
}
