// Gives a test account a new password, when the old one is lost. The server has no "forgot password" page, because it
// sends no email. You run it yourself, signed in to the right Cloudflare account, and type the password when it asks:
//   node scripts/reset-password.mjs staging|production manager-a@example.com
// Only for example.com, which nobody owns: a real customer's password is not ours to change. It never shows the password,
// and only its hash leaves this computer. On staging, the GitHub secret TEST_USER_A_PASSWORD (or B) must change with it.
import { spawnSync } from "node:child_process";
import { hashPassword } from "better-auth/crypto";
import config from "../cloudflare.config.ts";

const [mode, email] = process.argv.slice(2);
if (!["staging", "production"].includes(mode) || !/^[a-z0-9.-]+@example\.com$/.test(email ?? "")) {
  throw new Error("Usage: node scripts/reset-password.mjs staging|production <name>@example.com");
}
if (!process.stdin.isTTY) throw new Error("Run this in your own terminal. It asks for the password there.");
const { id } = (await config({ mode })).worker.env.AUTH_DB;

// Reads one line and shows nothing of it.
function typed(question) {
  return new Promise((resolve, reject) => {
    let text = "";
    process.stdout.write(question);
    process.stdin.setRawMode(true).setEncoding("utf8").resume();
    const done = (finish) => {
      process.stdin.off("data", read).setRawMode(false).pause();
      process.stdout.write("\n");
      finish();
    };
    const read = (chunk) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n") return done(() => resolve(text));
        if (c === "\u0003") return done(() => reject(new Error("Stopped. Nothing was changed.")));
        text = c === "\u007f" || c === "\b" ? text.slice(0, -1) : text + c;
      }
    };
    process.stdin.on("data", read);
  });
}

const password = await typed(`New password for ${email} on ${mode} (10 to 128 characters, nothing is shown): `);
if (password.length < 10 || password.length > 128) throw new Error("It must have 10 to 128 characters. Nothing was changed.");
if ((await typed("The same again: ")) !== password) throw new Error("The two are not the same. Nothing was changed.");

// The hash is hex digits and a colon, and the email was checked above, so both can sit inside the SQL text.
const hash = await hashPassword(password);
if (!/^[0-9a-f]+:[0-9a-f]+$/.test(hash)) throw new Error("Better Auth makes another kind of hash now. Nothing was changed.");
const sql = `update "account" set "password" = '${hash}' where "providerId" = 'credential' and "userId" = (select "id" from "user" where "email" = '${email}') returning "id"`;
const r = spawnSync(process.execPath, ["node_modules/cf/bin/cf", "d1", "query", id, "--sql", sql], { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] });
if (r.status !== 0) throw new Error("cf d1 query failed. Look at its message above.");
const answer = JSON.parse(r.stdout);
const rows = (Array.isArray(answer) ? answer : (answer.result ?? [answer])).flatMap((part) => part.results ?? []);
if (rows.length !== 1) throw new Error(`${rows.length} accounts changed, not 1. Is there an account ${email} on ${mode}?`);
console.log(`Done. ${email} on ${mode} has the new password.`);
