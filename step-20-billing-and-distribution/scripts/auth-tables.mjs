// Creates or updates the sign-in tables of one environment (migrations/), in the database whose ID is in cloudflare.config.ts.
//   node scripts/auth-tables.mjs production
//   node scripts/auth-tables.mjs production --checks     also lets scripts/login.mjs sign in, for the oracle. Only after the
//                                                       first deploy and one smoke test, because it needs a row they make.
// A server for real customers should not have --checks. This step has one server, and only made-up companies are on it.
import { spawnSync } from "node:child_process";
import config from "../cloudflare.config.ts";

const [mode, checks] = process.argv.slice(2);
if (mode !== "production" || (checks && checks !== "--checks")) throw new Error("Usage: node scripts/auth-tables.mjs production [--checks]");
const { id } = (await config({ mode })).worker.env.AUTH_DB;
if (/^[0-]+$/.test(id)) throw new Error(`${mode} has no D1 ID yet. Run scripts/create-resources.mjs first.`);
const dir = checks ? "verification/checks-client" : "migrations";
process.exitCode = spawnSync(process.execPath, ["node_modules/cf/bin/cf", "d1", "migrations", "apply", id, "--dir", dir], { stdio: "inherit" }).status ?? 1;
