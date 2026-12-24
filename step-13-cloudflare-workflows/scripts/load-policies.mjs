// Loads one set of policy files into one company, on an owner connection.
import fs from "node:fs";
import path from "node:path";
import { passageText, saveDocument, splitRules } from "../src/policies.ts";

export async function inCompany(query, orgId, fn) {
  await query("begin");
  try {
    await query("select set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await fn();
    await query("commit");
    return result;
  } catch (error) {
    await query("rollback");
    throw error;
  }
}

export async function loadPolicies(query, ai, orgId, set) {
  const dir = path.join("policies", `company-${set}`);
  let passages = 0;
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const rules = splitRules(fs.readFileSync(path.join(dir, name), "utf8"));
    const vectors = await ai.embed(rules.map((r) => passageText(name, r.content)));
    await inCompany(query, orgId, () =>
      saveDocument(query, orgId, { name, rules, vectors, model: ai.model, userId: "npm-run-embed" }));
    passages += rules.length;
  }
  return passages;
}
