// Gives the connector role (stockroom_app) a new random password and login right, and
// writes its connection string to a git-ignored file. Nothing secret is printed.
// Usage: npm run app-password                  -> DEV_DATABASE_URL in .dev.vars
//        node scripts/set-app-password.mjs --staging      -> hyperdrive.json, the request that "npx cf hyperdrive create"
//        node scripts/set-app-password.mjs --production      sends, with query caching off
// The role is shared by every database of the branch, so one password serves both.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { namesOf } from "../src/environments.ts";
import { connect, environment } from "./connect.mjs";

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
if (environment !== "development") {
  url.hostname = url.hostname.replace("-pooler", ""); // Hyperdrive wants the direct host
  const request = (name, database) =>
    JSON.stringify({
      name,
      origin: { scheme: "postgres", host: url.hostname, port: 5432, database, user: url.username, password },
      // A cached answer could be out of date, or belong to an earlier question. Always ask Neon.
      caching: { disabled: true },
    });
  fs.writeFileSync("hyperdrive.json", request(namesOf(environment).hyperdrive, url.pathname.slice(1)));
  console.log("Wrote hyperdrive.json. It holds a password: delete it after creating the config.");
} else {
  const old = fs.existsSync(".dev.vars") ? fs.readFileSync(".dev.vars", "utf8").split(/\r?\n/) : [];
  const lines = old.filter((l) => l && !l.startsWith("DEV_DATABASE_URL="));
  fs.writeFileSync(".dev.vars", [...lines, `DEV_DATABASE_URL=${url}`, ""].join("\n"));
  console.log("Wrote DEV_DATABASE_URL to .dev.vars");
}
