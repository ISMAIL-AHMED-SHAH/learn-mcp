// Applies the numbered SQL files in db/migrations/ once each. Every company is in this one database.
// Usage: npm run migrate                     (development database)
//        node scripts/migrate.mjs --staging | --production
import { connect } from "./connect.mjs";
import { applyMigrations } from "./migrations.mjs";

const { client } = await connect();
try {
  await applyMigrations(client);
  console.log("migrations up to date");
} finally {
  await client.end();
}
