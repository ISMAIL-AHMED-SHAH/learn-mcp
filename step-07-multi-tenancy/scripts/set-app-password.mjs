// Gives the connector role (stockroom_app) a new random password and login right, and
// writes its connection string to a git-ignored file. Nothing secret is printed.
// Usage: npm run app-password                  -> DEV_DATABASE_URL in .dev.vars
//        node scripts/set-app-password.mjs --production -> .env.hyperdrive (shared database) and
//        .env.hyperdrive.enterprise (the dedicated database): for Hyperdrive only
// The role is shared by every database of the branch, so one password serves both.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { DEDICATED_DATABASE } from "../src/tenant-databases.ts";
import { connect, production } from "./connect.mjs";

const password = `${randomBytes(32).toString("base64url")}aA1_`; // no quotes or spaces
const { client, query, url } = await connect();
try {
  // The password is made here from a safe alphabet, so it can sit inside the SQL text.
  await query(`alter role stockroom_app with login password '${password}'`);
} finally {
  await client.end();
}

url.username = "stockroom_app";
url.password = password;
if (production) {
  url.hostname = url.hostname.replace("-pooler", ""); // Hyperdrive wants the direct host
  fs.writeFileSync(".env.hyperdrive", `${url}\n`);
  fs.writeFileSync(".env.hyperdrive.enterprise", `${new URL(`/${DEDICATED_DATABASE}${url.search}`, url)}\n`);
  console.log("Wrote .env.hyperdrive and .env.hyperdrive.enterprise. Delete both after creating the Hyperdrive configs.");
} else {
  const old = fs.existsSync(".dev.vars") ? fs.readFileSync(".dev.vars", "utf8").split(/\r?\n/) : [];
  const lines = old.filter((l) => l && !l.startsWith("DEV_DATABASE_URL="));
  fs.writeFileSync(".dev.vars", [...lines, `DEV_DATABASE_URL=${url}`, ""].join("\n"));
  console.log("Wrote DEV_DATABASE_URL to .dev.vars");
}
