// Measures retrieval on a fixed question set, with the same SQL the tools use.
// It loads both policy sets into two throwaway companies (eval-a, eval-b) on the development
// branch, asks every question, deletes those rows, and fails if a number drops.
// Usage: npm run eval:retrieval                       (real model, needs .dev.vars.workers-ai)
//        node scripts/eval-retrieval.mjs --test-embedder   (offline, what CI runs)
import fs from "node:fs";
import { THRESHOLDS } from "../src/embed.ts";
import { searchPassages } from "../src/policies.ts";
import { args, connect, environment } from "./connect.mjs";
import { embedder } from "./embedder.mjs";
import { inCompany, loadPolicies } from "./load-policies.mjs";

if (environment !== "development") throw new Error("The eval writes test companies: run it on the development branch only.");
const ai = embedder(args.includes("--test-embedder"));
const set = JSON.parse(fs.readFileSync("evals/retrieval.json", "utf8"));
const codes = JSON.parse(fs.readFileSync("evals/codes.json", "utf8"));
const { client, query } = await connect();
const org = (c) => `eval-${c}`;
const clean = async () => {
  for (const c of ["a", "b"]) {
    await inCompany(query, org(c), () => query("delete from public.policy_documents where org_id = $1", [org(c)]));
  }
};

// Every question is searched once with no cut-off; thresholds are then applied to the results.
async function ask(list) {
  const vectors = await ai.embed(list.map((q) => q.question));
  const out = [];
  for (const [i, q] of list.entries()) {
    const hits = await inCompany(query, org(q.company), () => searchPassages(query, org(q.company), vectors[i], ai.model, -1));
    out.push({ ...q, hits });
  }
  return out;
}
const matches = (h, e) => h.document === e.document && h.line === e.line;
function score(results, threshold) {
  let found = 0;
  let abstained = 0;
  for (const r of results) {
    const kept = r.hits.filter((h) => h.similarity >= threshold);
    if (r.expect === "abstain") abstained += kept.length === 0 ? 1 : 0;
    else found += kept.some((h) => matches(h, r.expect)) ? 1 : 0;
  }
  return { found, abstained };
}

let failed = false;
try {
  await clean();
  await loadPolicies(query, ai, org("a"), "a");
  await loadPolicies(query, ai, org("b"), "b");
  const results = await ask(set.questions);
  const threshold = THRESHOLDS[ai.model];
  const answerable = set.questions.filter((q) => q.expect !== "abstain").length;
  for (const r of results) {
    const top = r.hits[0];
    console.log(`${r.company}  ${String(top?.similarity ?? "-").padEnd(6)} ${top ? `${top.document}:${top.line}` : "-"}  ${r.question}`);
  }
  const now = score(results, threshold);
  console.log(`\nmodel ${ai.model}, threshold ${threshold}`);
  console.log(`found in top three: ${now.found}/${answerable}   correct abstentions: ${now.abstained}/${set.questions.length - answerable}`);
  console.log("\nthreshold sweep:");
  for (let t = 20; t <= 75; t += 5) {
    const s = score(results, t / 100);
    console.log(`  ${(t / 100).toFixed(2)}  found ${s.found}/${answerable}  abstained ${s.abstained}/${set.questions.length - answerable}`);
  }
  // Search by words beside search by meaning, for codes. Reported only: it does not gate.
  const byMeaning = await ask(codes.questions);
  let words = 0;
  for (const q of codes.questions) {
    const rows = await inCompany(query, org(q.company), () =>
      query(
        `select d.name as document, p.line::int as line from public.policy_passages p
         join public.policy_documents d on d.org_id = $1 and d.id = p.document_id
         where p.org_id = $1 and strpos(lower(p.content), lower($2)) > 0 limit 3`,
        [org(q.company), q.question],
      ));
    words += rows.some((h) => matches(h, q.expect)) ? 1 : 0;
  }
  console.log(`\nproduct codes: by meaning ${score(byMeaning, threshold).found}/${codes.questions.length}, by words ${words}/${codes.questions.length}`);
  failed = now.found < set.minimum.found_in_top_three || now.abstained < set.minimum.abstained;
} finally {
  await clean();
  await client.end();
}
if (failed) {
  console.error("\nFAILED: retrieval is worse than the minimum in evals/retrieval.json");
  process.exit(1);
}
console.log("\nOK");
