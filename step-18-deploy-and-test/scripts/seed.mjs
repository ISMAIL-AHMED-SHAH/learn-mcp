// Usage: npm run seed -- <companyId> [--staging|--production]   (the company id is in the sign-in token)
// Goes to the database the company lives in (shared, or its own dedicated one).
import { seedCompany } from "../src/seed.ts";
import { args, connect, databaseFor } from "./connect.mjs";

const orgId = args[0];
if (!orgId) throw new Error("Usage: npm run seed -- <companyId>");
const { client, query } = await connect(await databaseFor(orgId));
try {
  console.log("seeded", orgId, await seedCompany(query, orgId));
} finally {
  await client.end();
}
