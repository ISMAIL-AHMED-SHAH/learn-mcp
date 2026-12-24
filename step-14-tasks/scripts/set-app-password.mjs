// Gives the connector role (stockroom_app) a new random password and login right, and
// writes its connection string to a git-ignored file. Nothing secret is printed.
// Usage: npm run app-password                  -> DEV_DATABASE_URL in .dev.vars
//        node scripts/set-app-password.mjs --production -> hyperdrive.json (shared database) and
//        hyperdrive.enterprise.json (the dedicated database): the two requests that
//        "npx cf hyperdrive create" sends, with query caching off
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
  const request = (name, database) =>
    JSON.stringify({
      name,
      origin: { scheme: "postgres", host: url.hostname, port: 5432, database, user: url.username, password },
      // A cached answer could be out of date, or belong to an earlier question. Always ask Neon.
      caching: { disabled: true },
    });
  fs.writeFileSync("hyperdrive.json", request("learn-mcp-step-14", url.pathname.slice(1)));
  fs.writeFileSync("hyperdrive.enterprise.json", request("learn-mcp-step-14-enterprise", DEDICATED_DATABASE));
  console.log("Wrote hyperdrive.json and hyperdrive.enterprise.json. They hold a password: delete both after creating the configs.");
} else {
  const old = fs.existsSync(".dev.vars") ? fs.readFileSync(".dev.vars", "utf8").split(/\r?\n/) : [];
  const lines = old.filter((l) => l && !l.startsWith("DEV_DATABASE_URL="));
  fs.writeFileSync(".dev.vars", [...lines, `DEV_DATABASE_URL=${url}`, ""].join("\n"));
  console.log("Wrote DEV_DATABASE_URL to .dev.vars");
}
