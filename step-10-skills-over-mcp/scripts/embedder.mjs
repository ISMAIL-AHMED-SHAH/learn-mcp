// Embeddings for the scripts that run on your machine. The real model is called through the
// Workers AI REST API with a token from the git-ignored file .dev.vars.workers-ai:
//   CLOUDFLARE_ACCOUNT_ID=...
//   WORKERS_AI_API_TOKEN=...
// (not CLOUDFLARE_API_TOKEN, which the Cloudflare CLIs would also use for deploys).
import fs from "node:fs";
import { checkVectors, REAL_MODEL, TEST_MODEL, testEmbedding } from "../src/embed.ts";

function setting(name) {
  if (process.env[name]) return process.env[name];
  const file = ".dev.vars.workers-ai";
  const line = fs.existsSync(file) && fs.readFileSync(file, "utf8").split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is missing. Put it in ${file}, or add --test-embedder.`);
  return line.slice(name.length + 1).trim();
}

export function embedder(useTest) {
  if (useTest) return { model: TEST_MODEL, embed: async (texts) => texts.map(testEmbedding) };
  const url = `https://api.cloudflare.com/client/v4/accounts/${setting("CLOUDFLARE_ACCOUNT_ID")}/ai/run/${REAL_MODEL}`;
  const authorization = `Bearer ${setting("WORKERS_AI_API_TOKEN")}`;
  return {
    model: REAL_MODEL,
    embed: async (texts) => {
      const res = await fetch(url, { method: "POST", headers: { authorization }, body: JSON.stringify({ text: texts }) });
      if (!res.ok) throw new Error(`Workers AI answered ${res.status}. Check the account id and the token's permission.`);
      return checkVectors((await res.json()).result?.data, texts.length);
    },
  };
}
