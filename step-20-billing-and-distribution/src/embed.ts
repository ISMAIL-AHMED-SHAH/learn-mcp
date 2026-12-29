// Text to vectors. One place, so passages and questions always use the same model.
// No imports on purpose: the Worker and the Node scripts both read this file.
export const DIMENSIONS = 1024;
export const REAL_MODEL = "@cf/baai/bge-m3";
export const TEST_MODEL = "test-bag-of-words";

// The lowest cosine similarity a passage or product needs. Below it, the search abstains.
// Each model has its own scale. Tune the real one with: npm run eval:retrieval
export const THRESHOLDS: Record<string, number> = { [REAL_MODEL]: 0.5, [TEST_MODEL]: 0.2 };

export type EmbedEnv = {
  AI?: { run(model: string, input: { text: string[] }): Promise<unknown> };
  // "test" selects the offline test embedder. Never set it on a deployed Worker.
  EMBEDDINGS?: string;
};

export const modelFor = (env: EmbedEnv): string => (env.EMBEDDINGS === "test" ? TEST_MODEL : REAL_MODEL);

const STOP = new Set(
  ("a an and are as at be before by can do does for from get give how i in is it its may me must my of on or our " +
    "s should so than that the their them there they this to up us we what when which who will with you your").split(" "),
);

// A deterministic stand-in for unit tests and CI. It only matches shared WORDS (with a very
// light stemmer), so it proves the plumbing and the SQL, not the quality of the real model.
export function testEmbedding(text: string): number[] {
  const vector = new Array<number>(DIMENSIONS).fill(0);
  for (const raw of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (STOP.has(raw)) continue;
    const word = raw.length > 3 ? raw.replace(/(ing|ed|es|s)$/, "") : raw;
    let hash = 2166136261;
    for (let i = 0; i < word.length; i++) hash = Math.imul(hash ^ word.charCodeAt(i), 16777619) >>> 0;
    vector[hash % DIMENSIONS] += 1;
  }
  const length = Math.hypot(...vector);
  // pgvector cannot compare an all-zero vector (the distance is NaN).
  if (length === 0) vector[0] = 1;
  return length === 0 ? vector : vector.map((v) => v / length);
}

// Fails loudly unless there is exactly one vector of 1,024 numbers per text.
export function checkVectors(data: unknown, count: number): number[][] {
  const ok =
    Array.isArray(data) &&
    data.length === count &&
    data.every((v) => Array.isArray(v) && v.length === DIMENSIONS && v.every((n) => Number.isFinite(n)));
  if (!ok) throw new Error(`The embeddings model must return ${count} vector(s) of ${DIMENSIONS} numbers`);
  return data as number[][];
}

export async function embed(env: EmbedEnv, texts: string[]): Promise<number[][]> {
  if (env.EMBEDDINGS === "test") return texts.map(testEmbedding);
  if (!env.AI) throw new Error("The AI binding is missing");
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    const out = (await env.AI.run(REAL_MODEL, { text: batch })) as { data?: unknown };
    vectors.push(...checkVectors(out?.data, batch.length));
  }
  return vectors;
}
