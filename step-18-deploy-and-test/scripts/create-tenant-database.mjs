// Creates the dedicated tenant database (a second database inside the same Neon branch).
// It changes cloud state, so YOU run it. It does nothing if the database already exists.
// Usage: node scripts/create-tenant-database.mjs                  (development branch)
//        node scripts/create-tenant-database.mjs --production     (also: --staging)
// Then: npm run migrate:all
import { DEDICATED_DATABASE } from "../src/tenant-databases.ts";
import { connect } from "./connect.mjs";

const { client, query } = await connect();
try {
  const found = await query("select 1 from pg_database where datname = $1", [DEDICATED_DATABASE]);
  if (found.length > 0) {
    console.log(`database "${DEDICATED_DATABASE}" already exists`);
  } else {
    // A fixed name from src/tenant-databases.ts, never user input. CREATE DATABASE cannot take parameters.
    await query(`create database "${DEDICATED_DATABASE}"`);
    console.log(`created database "${DEDICATED_DATABASE}"`);
  }
} finally {
  await client.end();
}
