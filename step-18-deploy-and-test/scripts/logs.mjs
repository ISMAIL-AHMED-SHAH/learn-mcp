// Looks in the server's stored logs and traces, through the Cloudflare CLI (you must be signed in: npx cf auth whoami).
//   npm run logs                        the last hour of tool calls
//   npm run logs -- <text> [minutes]    every line that holds the text, for example a request ID or database_error
//   npm run logs -- --traces [minutes]  the list of traces
//   add --staging for the staging server; without it: production
// It builds the long "cf o11y telemetry query" command, because its JSON is hard to type in PowerShell.
import { spawnSync } from "node:child_process";
import { namesOf } from "../src/environments.ts";

const WORKER = namesOf(process.argv.includes("--staging") ? "staging" : "production").worker;
const args = process.argv.slice(2).filter((a) => a !== "--staging");
const traces = args[0] === "--traces";
const text = traces ? undefined : (args[0] ?? "tool_call");
const minutes = Number(args[1] ?? 60);
if (!(minutes > 0)) throw new Error("The second value is a number of minutes.");

const to = Date.now();
const body = {
  queryId: "adhoc", // needed by the API, not saved
  view: traces ? "traces" : "events",
  limit: 50,
  timeframe: { from: to - minutes * 60_000, to },
  parameters: {
    filters: [{ key: "$metadata.service", operation: "eq", type: "string", value: WORKER }],
    ...(text ? { needle: { value: text, matchCase: true } } : {}),
  },
};
// cf's own file, started with node: no shell, so nothing can go wrong with the quotes.
const cf = ["node_modules/cf/bin/cf", "o11y", "telemetry", "query", "--body", JSON.stringify(body), ...(args.includes("--dry-run") ? ["--dry-run"] : [])];
process.exitCode = spawnSync(process.execPath, cf, { stdio: "inherit" }).status ?? 1;
