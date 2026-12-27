// Creates or updates the sign-in tables of one environment (migrations/), in the database whose ID is in cloudflare.config.ts.
//   node scripts/auth-tables.mjs staging|production
//   node scripts/auth-tables.mjs staging --checks     also lets scripts/login*.mjs sign in. Staging only, and only after
//                                                    the first deploy and one smoke test, because it needs a row they make
import { spawnSync } from "node:child_process";
import config from "../cloudflare.config.ts";

const [mode, checks] = process.argv.slice(2);
if (!["staging", "production"].includes(mode) || (checks && checks !== "--checks")) throw new Error("Usage: node scripts/auth-tables.mjs staging|production [--checks]");
if (checks && mode === "production") throw new Error("The check scripts must not be an app on the production server.");
const { id } = (await config({ mode })).worker.env.AUTH_DB;
if (/^[0-]+$/.test(id)) throw new Error(`${mode} has no D1 ID yet. Run scripts/create-resources.mjs first.`);
const dir = checks ? "verification/checks-client" : "migrations";
process.exitCode = spawnSync(process.execPath, ["node_modules/cf/bin/cf", "d1", "migrations", "apply", id, "--dir", dir], { stdio: "inherit" }).status ?? 1;
