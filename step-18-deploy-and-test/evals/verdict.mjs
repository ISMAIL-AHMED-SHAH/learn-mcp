// May this release go on, as far as the evals are concerned? No network here, so test/evals.spec.ts tests it.

const sorted = (value) =>
  Array.isArray(value) ? value.map(sorted)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]))
  : value;

// An app does not show the model a tool that only a widget may call.
export const forModel = (tools) => tools.filter((t) => t._meta?.ui?.visibility?.includes("model") ?? true);

// A short code for everything the model reads when it chooses a tool. One changed word gives another code.
export async function fingerprint(tools) {
  const seen = forModel(tools).map(({ name, description, inputSchema }) => sorted({ name, description, inputSchema }));
  seen.sort((a, b) => (a.name < b.name ? -1 : 1));
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(seen)));
  return [...new Uint8Array(hash)].slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The manual pass counts only for the tools it was made with, only if it is complete, and only if it is as good as before.
export function manualVerdict(markdown, code, baseline, prompts) {
  const madeWith = /^Tools: `([0-9a-f]+)`/m.exec(markdown)?.[1];
  if (madeWith !== code) {
    return [`the tools changed since the manual pass (it says ${madeWith ?? "nothing"}, the server has ${code}). Repeat the prompts that the change can touch, then write the new code in evals/results-manual.md`];
  }
  const cells = (line) => line.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim());
  const lines = markdown.split(/\r?\n/);
  const top = lines.findIndex((line) => line.startsWith("| # |"));
  if (top === -1) return ["evals/results-manual.md has no table"];
  const head = cells(lines[top]);
  const rows = [];
  for (const line of lines.slice(top + 2)) {
    if (!line.startsWith("|")) break;
    rows.push(cells(line));
  }
  const problems = [];
  if (rows.length !== prompts) problems.push(`the table has ${rows.length} prompts, not ${prompts}`);
  for (const [app, least] of [["Claude", baseline.claude], ["ChatGPT", baseline.chatgpt]]) {
    const column = head.indexOf(app);
    const empty = rows.filter((row) => !row[column]).map((row) => row[0]);
    const passed = rows.filter((row) => /^pass\b/i.test(row[column] ?? "")).length;
    if (empty.length) problems.push(`${app} has no result for ${empty.join(", ")}`);
    else if (passed < least) problems.push(`${app} passed ${passed} of ${rows.length}, before it was ${least}`);
  }
  return problems;
}

export function automatedVerdict(scores, baseline) {
  if (!baseline) return ["there is no saved result yet. Look at this one, then write it in evals/baseline.json as \"automated\""];
  return ["choice", "live"].filter((part) => scores[part] < baseline[part]).map((part) => `${part}: ${scores[part]} passed, before it was ${baseline[part]}`);
}
