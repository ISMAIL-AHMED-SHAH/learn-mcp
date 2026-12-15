// Gives the connector role (stockroom_app) a new random password and login right, and
// writes its connection string to a git-ignored file. Nothing secret is printed.
// Usage: npm run app-password                  -> DEV_DATABASE_URL in .dev.vars
//        npm run app-password -- --production  -> .env.hyperdrive (for Hyperdrive only)
import { randomBytes } from "node:crypto";
import fs from "node:fs";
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
  console.log("Wrote .env.hyperdrive. Delete it after creating the Hyperdrive config.");
} else {
  const old = fs.existsSync(".dev.vars") ? fs.readFileSync(".dev.vars", "utf8").split(/\r?\n/) : [];
  const lines = old.filter((l) => l && !l.startsWith("DEV_DATABASE_URL="));
  fs.writeFileSync(".dev.vars", [...lines, `DEV_DATABASE_URL=${url}`, ""].join("\n"));
  console.log("Wrote DEV_DATABASE_URL to .dev.vars");
}
