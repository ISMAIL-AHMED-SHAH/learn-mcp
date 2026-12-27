// Stops a release when the model would choose tools worse than before. The pipeline runs it against staging:
//   npm run evals:gate             after a sign-in as test user a
// With an API key (ANTHROPIC_API_KEY) it runs the evals and compares the score with evals/baseline.json.
// Without one it runs nothing: it checks that the manual pass in evals/results-manual.md was made with exactly the
// tools that are on the server now, is complete, and is as good as before. That is weaker, and it says so.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { connectAs } from "../scripts/mcp.mjs";
import { automatedVerdict, fingerprint, manualVerdict } from "./verdict.mjs";

const baseline = JSON.parse(fs.readFileSync("evals/baseline.json", "utf8"));
let problems;
if (process.env.ANTHROPIC_API_KEY) {
  const SCORES = "evals/scores.json";
  fs.rmSync(SCORES, { force: true });
  const run = spawnSync(process.execPath, ["evals/run.mjs"], { stdio: "inherit" });
  problems = run.status === 0 && fs.existsSync(SCORES) ? automatedVerdict(JSON.parse(fs.readFileSync(SCORES, "utf8")), baseline.automated) : ["the evals did not finish"];
} else {
  console.log("No ANTHROPIC_API_KEY, so no prompt is sent. Checking the manual pass instead.");
  const server = await connectAs("a");
  const code = await fingerprint((await server.listTools()).tools);
  await server.close();
  const { length } = JSON.parse(fs.readFileSync("evals/prompts.json", "utf8"));
  problems = manualVerdict(fs.readFileSync("evals/results-manual.md", "utf8"), code, baseline.manual, length);
}
for (const problem of problems) console.error(`FAIL  ${problem}`);
if (problems.length) process.exitCode = 1;
else console.log("ok    the evals are as good as before.");
