// Asks the deployed server the oracle's questions, as the two test users, and compares the answers with
// verification/oracle.md:   npm run oracle
// It writes verification/oracle-results.md, and ends with 1 if anything differs. It changes nothing on the server.
//
// While an answer in oracle.md is empty it stops and shows nothing: an oracle filled in after seeing the server's
// answer proves only that the server agrees with itself.
import fs from "node:fs";
import { connectAs } from "../scripts/mcp.mjs";
import { readAnswers, same, valueAt } from "./match.mjs";

const RESULTS = "verification/oracle-results.md";
const cases = JSON.parse(fs.readFileSync("verification/cases.json", "utf8"));
const show = (value) => (Array.isArray(value) ? value.join(", ") : String(value ?? "nothing"));

async function main() {
  const answers = readAnswers(fs.readFileSync("verification/oracle.md", "utf8"));
  const empty = cases.filter((c) => !answers.get(c.id)).map((c) => c.id);
  if (empty.length) throw new Error(`oracle.md has no answer yet for ${empty.join(", ")}. Work them out first, without the server.`);

  const users = { a: await connectAs("a"), b: await connectAs("b") };
  // The second sign-in can quietly use the first one's browser session. Then case 11 would prove nothing.
  const companyOf = async (client) => (await client.callTool({ name: "list_my_companies", arguments: {} })).structuredContent?.companies?.find((c) => c.this_connection)?.name;
  const [companyA, companyB] = [await companyOf(users.a), await companyOf(users.b)];
  if (!companyA || !companyB || companyA === companyB) throw new Error(`a and b must be signed in to two different companies, but they are in "${companyA}" and "${companyB}". Sign in again, b in a private window.`);
  console.log(`a: ${companyA}   b: ${companyB}\n`);

  const rows = [];
  for (const c of cases) {
    const result = await users[c.user].callTool({ name: c.tool, arguments: c.arguments });
    const found = result.isError ? undefined : valueAt(result.structuredContent, c.value);
    const actual = c.first && Array.isArray(found) ? found.slice(0, c.first) : found; // the question asks for the first few only
    const matched = same(c.match, answers.get(c.id), actual);
    rows.push({ ...c, answer: answers.get(c.id), actual, matched });
    console.log(`${matched ? "match   " : "MISMATCH"}  ${String(c.id).padStart(2)}  ${c.question}`);
    if (!matched) console.log(`              oracle: ${answers.get(c.id)}\n              server: ${result.isError ? result.content[0].text : show(actual)}`);
  }
  await Promise.all(Object.values(users).map((client) => client.close()));

  // A comparison that cannot fail proves nothing. One cent more must be a mismatch.
  const money = rows.find((r) => r.match === "money" && r.actual > 0);
  const caught = money !== undefined && !same("money", (money.actual + 0.01).toFixed(2), money.actual);
  console.log(`\nThe planted wrong answer (one cent too much, case ${money?.id}) was ${caught ? "caught" : "NOT caught"}.`);

  const good = rows.filter((r) => r.matched).length;
  fs.writeFileSync(RESULTS, `# The oracle compared with the server

${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. **${good} of ${rows.length} match.** Made by \`npm run oracle\`.
A planted wrong answer, one cent too much, was ${caught ? "caught" : "NOT caught: do not trust this table"}.

| # | Question | As user | Tool | Oracle | Server | Result |
| --- | --- | --- | --- | --- | --- | --- |
${rows.map((r) => `| ${r.id} | ${r.question} | ${r.user} | ${r.tool} | ${r.answer} | ${show(r.actual)} | ${r.matched ? "match" : "**MISMATCH**"} |`).join("\n")}
`);
  console.log(`${good} of ${rows.length} match. Wrote ${RESULTS}.`);
  if (good < rows.length || !caught) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(`The comparison did not run. ${error.message}`);
  process.exitCode = 2;
}
