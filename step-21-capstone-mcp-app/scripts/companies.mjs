// Lists the companies of one environment with their IDs and people, from the sign-in database.
//   node scripts/companies.mjs staging|production
import { spawnSync } from "node:child_process";
import config from "../cloudflare.config.ts";

const mode = process.argv[2];
if (!["staging", "production"].includes(mode)) throw new Error("Usage: node scripts/companies.mjs staging|production");
const { id } = (await config({ mode })).worker.env.AUTH_DB;
const sql = `select o."id" as company_id, o."name" as company, u."email" as person, m."role" as role from "organization" o join "member" m on m."organizationId" = o."id" join "user" u on u."id" = m."userId" order by o."name"`;
const r = spawnSync(process.execPath, ["node_modules/cf/bin/cf", "d1", "query", id, "--sql", sql], { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] });
if (r.status !== 0) throw new Error("cf d1 query failed. Look at its message above.");
const answer = JSON.parse(r.stdout);
console.table((Array.isArray(answer) ? answer : (answer.result ?? [answer])).flatMap((part) => part.results ?? []));
