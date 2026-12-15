// Usage: npm run seed -- <companyId>   (the company id is the one in the sign-in token)
import fs from "node:fs";
import { sqlFor } from "../src/db.ts";
import { seedCompany } from "../src/seed.ts";

const orgId = process.argv[2];
if (!orgId) throw new Error("Usage: npm run seed -- <companyId>");
const line = fs.readFileSync(process.argv[3] === "production" ? ".dev.vars.production" : ".dev.vars", "utf8").split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
const run = sqlFor({ DATABASE_URL: line.slice("DATABASE_URL=".length) });
console.log("seeded", orgId, await seedCompany(run, orgId));