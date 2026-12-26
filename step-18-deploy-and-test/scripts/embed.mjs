// Loads a company's sample policies and embeds its product descriptions.
// Usage: node scripts/embed.mjs <companyId> <a|b> [--staging|--production] [--test-embedder]
import { saveProductVector } from "../src/policies.ts";
import { args, connect, databaseFor } from "./connect.mjs";
import { embedder } from "./embedder.mjs";
import { inCompany, loadPolicies } from "./load-policies.mjs";

const useTest = args.includes("--test-embedder");
const [orgId, set] = args.filter((a) => a !== "--test-embedder");
if (!orgId || !["a", "b"].includes(set)) throw new Error("Usage: node scripts/embed.mjs <companyId> <a|b>");
const ai = embedder(useTest);
const { client, query } = await connect(await databaseFor(orgId));
try {
  console.log(`passages saved: ${await loadPolicies(query, ai, orgId, set)}`);
  const products = await inCompany(query, orgId, () =>
    query("select id::int as id, name, description from public.products where org_id = $1 and description is not null order by id", [orgId]));
  if (products.length === 0) {
    console.log("no products with descriptions: run the seed for this company first, then embed again");
  } else {
    const vectors = await ai.embed(products.map((p) => `${p.name}: ${p.description}`));
    await inCompany(query, orgId, async () => {
      for (const [i, p] of products.entries()) await saveProductVector(query, orgId, p.id, vectors[i], ai.model);
    });
    console.log(`product descriptions embedded: ${products.length}`);
  }
} finally {
  await client.end();
}
