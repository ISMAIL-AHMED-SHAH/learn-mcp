// Releases a version step by step, and takes it back. It drives the Cloudflare CLI, so be signed in (or, in CI, have a token).
//   node scripts/release.mjs staging|production status
//   node scripts/release.mjs production upload             uploads the build that is there (cf build), with no traffic
//   node scripts/release.mjs production start              10 percent of the traffic for the uploaded version
//   node scripts/release.mjs production finish             100 percent, and the queues' and clock's settings
//   node scripts/release.mjs staging|production rollback [version ID]
// upload, start and finish find "their" version by its tag: the commit in GITHUB_SHA, or --tag <text>.
// A rollback takes back the code only. Data, queues and the clock stay as they are (RELEASE.md).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { namesOf } from "../src/environments.ts";
import { describe, listOf, rollbackTarget, split } from "./release-plan.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--tag");
const tag = (at >= 0 ? args.splice(at, 2)[1] : process.env.GITHUB_SHA)?.slice(0, 12);
const [environment, action, id] = args;
if (!["staging", "production"].includes(environment) || !["status", "upload", "start", "finish", "rollback"].includes(action)) {
  throw new Error("Usage: node scripts/release.mjs staging|production status|upload|start|finish|rollback");
}
const { worker } = namesOf(environment);

// cf's own file, started with node: no shell, so nothing can go wrong with the quotes.
function cf(command, { json = true } = {}) {
  const r = spawnSync(process.execPath, ["node_modules/cf/bin/cf", ...command], { encoding: "utf8", stdio: ["ignore", json ? "pipe" : "inherit", "inherit"], maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`cf ${command.slice(0, 3).join(" ")} failed`);
  return json ? JSON.parse(r.stdout) : undefined;
}
const deployments = () => listOf(cf(["workers", "deployments", "list", "--worker", worker]), "deployments");
const deploy = (versions) => cf(["workers", "deployments", "create", "--worker", worker, "--strategy", "percentage", "--versions", JSON.stringify(versions)]);

function uploaded() {
  if (!tag) throw new Error("Which version? Give --tag, the one that was used for the upload.");
  const found = listOf(cf(["workers", "versions", "list", "--worker", worker, "--per-page", "50"]), "items").find((v) => v.annotations?.["workers/tag"] === tag);
  if (!found) throw new Error(`No uploaded version has the tag ${tag}.`);
  return found.id;
}

// The next job of the pipeline needs the version ID, for the smoke test.
const tellCi = (version) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);

if (action === "status") {
  console.log(describe(deployments()));
} else if (action === "upload") {
  if (!tag) throw new Error("Give --tag, for example the short commit.");
  cf(["workers", "versions", "create", "--prebuilt", "--mode", environment, "--tag", tag, "--message", `release ${tag}`], { json: false });
  const version = uploaded();
  tellCi(version);
  console.log(`Uploaded version ${version}. It gets no traffic yet.`);
} else if (action === "start") {
  const version = uploaded();
  const plan = split(deployments(), version, 10);
  deploy(plan);
  tellCi(version);
  console.log(plan.map((v) => `${v.percentage}%  ${v.version_id}`).join("\n"));
} else if (action === "finish") {
  const version = uploaded();
  // Nobody may skip the 10 percent by starting this job alone.
  if (!deployments()[0]?.versions.some((v) => v.version_id === version)) throw new Error("This version has no traffic yet. Run start first.");
  deploy([{ version_id: version, percentage: 100 }]);
  // An uploaded version holds the code and the bindings. The queues' settings and the clock are applied apart.
  cf(["workers", "triggers", "deploy", "--prebuilt", "--mode", environment], { json: false });
  tellCi(version);
  console.log(`100%  ${version}`);
} else {
  const target = id ?? rollbackTarget(deployments());
  deploy([{ version_id: target, percentage: 100 }]);
  console.log(`Rolled back: 100%  ${target}\nNow run: node scripts/smoke.mjs ${environment} --version ${target}`);
}
