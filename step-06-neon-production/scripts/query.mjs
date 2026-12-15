// Runs one SQL statement as one company and prints the rows. For looking around, not for tools.
// Usage: node scripts/query.mjs <companyId> "select count(*) from orders"
import { args, connect } from "./connect.mjs";

const [orgId, sql] = args;
if (!orgId || !sql) throw new Error('Usage: node scripts/query.mjs <companyId> "<sql>"');
const { client, query } = await connect();
try {
  await query("begin read only");
  await query("select set_config('app.tenant_id', $1, true)", [orgId]);
  console.table(await query(sql));
  await query("commit");
} finally {
  await client.end();
}
