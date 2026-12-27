// Applies every pending migration to EVERY tenant database, in one run: the shared database
// first, then each dedicated one. A dedicated database that falls behind would break a tool
// only for its company, so migrations are never run by hand, one database at a time.
// Usage: npm run migrate:all                       (development branch)
//        node scripts/migrate-all.mjs --production (also: --staging)
import { TENANT_BINDINGS, DATABASE_BY_BINDING } from "../src/tenant-databases.ts";
import { connect } from "./connect.mjs";
import { applyMigrations } from "./migrations.mjs";

let failed = false;
for (const binding of TENANT_BINDINGS) {
  console.log(`\n== ${binding} ==`);
  let client;
  try {
    ({ client } = await connect(DATABASE_BY_BINDING[binding]));
    const n = await applyMigrations(client);
    console.log(n === 0 ? "already up to date" : `${n} migration(s) applied`);
  } catch (e) {
    failed = true;
    console.error(`FAILED for ${binding}: ${e.message}`);
    if (e.code === "3D000") console.error("That database does not exist yet. Run: node scripts/create-tenant-database.mjs");
  } finally {
    await client?.end();
  }
}
if (failed) process.exit(1);
console.log("\nevery tenant database is up to date");
