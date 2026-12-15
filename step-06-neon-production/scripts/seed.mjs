// Usage: npm run seed -- <companyId> [--production]   (the company id is in the sign-in token)
import { seedCompany } from "../src/seed.ts";
import { args, connect } from "./connect.mjs";

const orgId = args[0];
if (!orgId) throw new Error("Usage: npm run seed -- <companyId>");
const { client, query } = await connect();
try {
  console.log("seeded", orgId, await seedCompany(query, orgId));
} finally {
  await client.end();
}
