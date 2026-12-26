// Applies the numbered SQL files in db/migrations/ to the SHARED database only.
// To reach every tenant database (shared and dedicated) use: npm run migrate:all
// Usage: npm run migrate                  (development branch)
//        node scripts/migrate.mjs --production  (also: --staging)
import { connect } from "./connect.mjs";
import { applyMigrations } from "./migrations.mjs";

const { client } = await connect();
try {
  await applyMigrations(client);
  console.log("migrations up to date");
} finally {
  await client.end();
}
