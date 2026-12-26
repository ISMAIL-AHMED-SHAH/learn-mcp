// The eval set: does the model choose the right tool for what a user really says?
//   npm run evals                  both parts, and writes evals/results-automated.md
//   npm run evals -- --only 3,8    these prompts only, printed and not written
//   npm run evals -- --sheet       makes the empty table for the manual pass (never overwrites one)
//
// Part 1, choice only: the server's own tool list and one prompt go to the Claude API. The model says which tool it
//   would call. Nothing runs, so prompts that write are safe here.
// Part 2, live: a few read-only prompts with the server attached through the Claude API's MCP connector. Anthropic
//   calls the server, the tool runs, and the model answers from the result. Write tools are switched off, and the
//   token could not use them anyway (scope sales:read).
//
// Needs: node scripts/login.mjs a   and a line ANTHROPIC_API_KEY=... in .dev.vars. Each run costs a little: the cost
// is printed at the end. Widgets are not visible here; the manual pass checks them.
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { connectAs, tokenOf } from "../scripts/mcp.mjs";
import { judge } from "./match.mjs";

const MODEL = "claude-opus-5-6";
const EFFORT = "medium";
const PRICE = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 }; // dollars for a million tokens, December 2026
const AT_ONCE = 4;
const RESULTS = "evals/results-automated.md";
const SHEET = "evals/results-manual.md";
// The date is fixed, because the prompts say "this year" and the expected dates are written down.
const SYSTEM =
  "You are the assistant of Stockroom, a company that sells office products. Today is Friday 2026-12-25. " +
  "Use the tools when they can answer the user. Do not ask a question first when the message already says enough.";

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",").map(Number) : null;
const prompts = JSON.parse(fs.readFileSync("evals/prompts.json", "utf8")).filter((p) => !only || only.includes(p.id));

const cell = (text) => String(text).replaceAll("|", "\\|").replaceAll("\n", "<br>");
const expected = (test) => (test.tools.length ? test.tools.join(" or ") : "no tool");
const table = (head, rows) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n");

function writeSheet() {
  if (fs.existsSync(SHEET)) throw new Error(`${SHEET} is there already. Its results are yours, so it is not overwritten.`);
  const rows = prompts.map((p) => [p.id, p.who, p.prompt, expected(p), p.widget ?? "none", "", "", "", "", ""]);
  const head = ["#", "Who", "Prompt", "Expected tool", "Widget", "Claude, first", "Claude, final", "ChatGPT, first", "ChatGPT, final", "What happened"];
  fs.writeFileSync(SHEET, `# Evals: the manual pass

Every prompt in a **new chat**, in Claude and in ChatGPT. Write \`pass\`, or \`fail\` and which tool was called.
"First" is the result before any change to a description. "Final" is after the last change: test the failed ones again.

- \`manager\`: signed in as an admin of the company. \`staff\`: signed in as a member (an admin works too).
- When the app asks to confirm (13, 16, 21, 25), look at the tool it chose and then answer **no**, so nothing is saved.
- ChatGPT has no Tasks, so for 23 it calls \`start_sales_report\` or \`generate_sales_report\`: both are right.

${table(head, rows)}
`);
  console.log(`Wrote ${SHEET}.`);
}

function apiKey() {
  const line = fs.existsSync(".dev.vars") ? /^ANTHROPIC_API_KEY=(.+)$/m.exec(fs.readFileSync(".dev.vars", "utf8")) : null;
  const key = process.env.ANTHROPIC_API_KEY || line?.[1].trim();
  if (!key) throw new Error("No ANTHROPIC_API_KEY in .dev.vars. Without API credits, do the manual pass instead: npm run evals -- --sheet");
  return key;
}

const spent = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
function count(usage) {
  spent.input += usage.input_tokens;
  spent.cacheWrite += usage.cache_creation_input_tokens ?? 0;
  spent.cacheRead += usage.cache_read_input_tokens ?? 0;
  spent.output += usage.output_tokens;
}
const dollars = () => Object.entries(spent).reduce((sum, [kind, tokens]) => sum + (tokens * PRICE[kind]) / 1e6, 0);

// The first one runs alone, so that the others find the tool list in the cache and cost a twentieth.
async function runAll(items, work) {
  const results = [];
  const one = async (item) => {
    let result;
    try {
      result = await work(item);
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError) throw error; // the same for every prompt
      result = { pass: false, why: `no answer: ${error.message.slice(0, 200)}`, called: "" };
    }
    console.log(`${result.pass ? "pass" : "FAIL"}  ${String(item.id).padStart(2)}  ${item.prompt.split("\n")[0].slice(0, 70)}${result.pass ? "" : `\n          ${result.why}`}`);
    results.push({ test: item, ...result });
  };
  const waiting = [...items];
  if (waiting.length) await one(waiting.shift());
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (waiting.length) await one(waiting.shift());
  }));
  return results.sort((a, b) => a.test.id - b.test.id);
}

// A refusal or a cut-off answer is not a choice, so it must not pass as "called no tool".
const unfinished = (answer) => ["refusal", "max_tokens"].includes(answer.stop_reason) && `the answer stopped: ${answer.stop_reason}`;

async function choiceOnly(claude, tools) {
  const definitions = tools.map(({ name, description, inputSchema: { $schema, ...input_schema } }) => ({ name, description, input_schema }));
  definitions.at(-1).cache_control = { type: "ephemeral" };
  return runAll(prompts, async (test) => {
    const answer = await claude.messages.create({
      model: MODEL, max_tokens: 8000, system: SYSTEM, tools: definitions,
      thinking: { type: "adaptive" }, output_config: { effort: EFFORT },
      messages: [{ role: "user", content: test.prompt }],
    });
    count(answer.usage);
    const calls = answer.content.filter((block) => block.type === "tool_use");
    const stopped = unfinished(answer);
    return { called: calls.map((c) => c.name).join(", "), ...(stopped ? { pass: false, why: stopped } : judge(test, calls)) };
  });
}

async function live(claude, tools) {
  const { server, token } = tokenOf("a");
  const readOnly = tools.filter((t) => t.annotations?.readOnlyHint === true);
  return runAll(prompts.filter((p) => p.live), async (test) => {
    const answer = await claude.beta.messages.create({
      model: MODEL, max_tokens: 8000, system: SYSTEM, betas: ["mcp-client-2025-11-20"],
      thinking: { type: "adaptive" }, output_config: { effort: EFFORT },
      mcp_servers: [{ type: "url", name: "stockroom", url: server, authorization_token: token }],
      tools: [{
        type: "mcp_toolset", mcp_server_name: "stockroom", default_config: { enabled: false },
        configs: Object.fromEntries(readOnly.map((t) => [t.name, { enabled: true }])),
      }],
      messages: [{ role: "user", content: test.prompt }],
    });
    count(answer.usage);
    const calls = answer.content.filter((block) => block.type === "mcp_tool_use");
    const called = calls.map((c) => c.name).join(", ");
    const stopped = unfinished(answer);
    if (stopped) return { called, pass: false, why: stopped };
    const verdict = judge(test, calls);
    if (!verdict.pass) return { called, ...verdict };
    const first = answer.content.find((block) => block.type === "mcp_tool_result" && block.tool_use_id === calls[0].id);
    if (!first || first.is_error) return { called, pass: false, why: "the right tool was called, but it returned an error" };
    const text = answer.content.filter((block) => block.type === "text").map((block) => block.text).join("").trim();
    return { called, pass: text !== "", why: text ? "" : "the tool worked, but the model wrote no answer" };
  });
}

const score = (results) => `${results.filter((r) => r.pass).length} of ${results.length}`;
const rowsOf = (results) => results.map((r) => [r.test.id, r.test.prompt, expected(r.test), r.called || "no tool", r.pass ? "pass" : "FAIL", r.why]);

function report(part1, part2) {
  const head = ["#", "Prompt", "Expected", "Called", "Result", "Why"];
  const wrong = part1.filter((r) => !r.pass).map((r) => `- ${r.test.id}: expected ${expected(r.test)}. ${r.why}.`);
  return `# Evals: the automated run

${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC, ${MODEL}, effort ${EFFORT}. Cost: $${dollars().toFixed(2)}.
Made by \`npm run evals\`, and overwritten by the next run.

## Part 1, choice only: ${score(part1)}

The model saw the server's tool list and one prompt. No tool ran.

${table(head, rowsOf(part1))}

## Part 2, live and read-only: ${score(part2)}

The Claude API called the deployed server. A pass means: the right tool, no error from it, and an answer.

${table(head, rowsOf(part2))}

## What the model got wrong

${wrong.join("\n") || "Nothing in part 1."}
`;
}

async function main() {
  if (args.includes("--sheet")) return writeSheet();
  const claude = new Anthropic({ apiKey: apiKey() });
  const server = await connectAs("a");
  const { tools } = await server.listTools();
  await server.close();
  // An app does not show the model a tool that only a widget may call, so neither does this.
  const forModel = tools.filter((t) => t._meta?.ui?.visibility?.includes("model") ?? true);
  console.log(`${forModel.length} tools, ${prompts.length} prompts.\n\nPart 1, choice only`);
  const part1 = await choiceOnly(claude, forModel);
  console.log("\nPart 2, live and read-only");
  const part2 = await live(claude, forModel);
  console.log(`\nPart 1: ${score(part1)}. Part 2: ${score(part2)}. Cost: $${dollars().toFixed(2)}.`);
  if (!only) {
    fs.writeFileSync(RESULTS, report(part1, part2));
    console.log(`Wrote ${RESULTS}.`);
  }
}

try {
  await main();
} catch (error) {
  console.error(`The evals did not run. ${error.message}`);
  process.exitCode = 1;
}
