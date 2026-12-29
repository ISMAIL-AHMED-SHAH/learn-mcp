// Closes a company: deletes its stock, orders, suppliers, settings and playbook. DESTRUCTIVE, so it needs the word --really-close.
//   node scripts/close-company.mjs <companyId> --really-close [--staging|--production]
// The audit log stays, because it is the proof of what happened. The sign-in rows are in D1: it prints the command, which YOU run.
import { removeCompany } from "../src/seed.ts";
import { args, connect } from "./connect.mjs";

const [orgId, confirm] = args;
if (!orgId || confirm !== "--really-close") throw new Error("Usage: node scripts/close-company.mjs <companyId> --really-close [--staging|--production]");
const { client, query } = await connect();
try {
  await removeCompany(query, orgId);
} finally {
  await client.end();
}
console.log(`
The business rows of ${orgId} are deleted. Still to do by hand:
  1. Sign-in rows (D1): npx cf d1 query <the D1 ID in cloudflare.config.ts> --sql "delete from invitation where organizationId = '${orgId}'; delete from member where organizationId = '${orgId}'; delete from organization where id = '${orgId}'"
  2. Nothing for draft orders and call limits: each user's object empties itself within a day.
  3. Write down when and why the company was closed.`);
