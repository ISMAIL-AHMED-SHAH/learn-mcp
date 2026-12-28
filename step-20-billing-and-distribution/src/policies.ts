// Policy documents: splitting, saving and searching. Every query names the company ($1) itself
// AND runs under row-level security. No value imports: the Node scripts read this file too.
import type { Query } from "./db";

export const TOP_K = 3;
export const MAX_DOCUMENT_CHARS = 20000;
export const MAX_RULES = 100;
export const MAX_RULE_CHARS = 1000;
export const DOCUMENT_NAME = /^[a-z0-9][a-z0-9-]{0,59}\.md$/;

export class PolicyError extends Error {}

export type Rule = { line: number; content: string };
export type Passage = { document: string; line: number; content: string; similarity: number };
export type ProductHit = { product: string; description: string; list_price: number; similarity: number };

// One passage per numbered rule. "line" is the line number in the file, so a person can open
// the document and check. Blank lines and # headings are skipped. Anything else is refused,
// because silently dropping a line could drop an exception to a rule.
export function splitRules(text: string): Rule[] {
  if (text.length > MAX_DOCUMENT_CHARS) throw new PolicyError(`The document is too large (at most ${MAX_DOCUMENT_CHARS} characters).`);
  const rules: Rule[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const content = raw.trim();
    if (content === "" || content.startsWith("#")) return;
    if (!/^\d+\.\s+\S/.test(content)) {
      throw new PolicyError(`Line ${index + 1} is not a numbered rule. Write each rule on one line, like "1. ...".`);
    }
    if (content.length > MAX_RULE_CHARS) throw new PolicyError(`The rule on line ${index + 1} is longer than ${MAX_RULE_CHARS} characters.`);
    rules.push({ line: index + 1, content });
  });
  if (rules.length === 0) throw new PolicyError("The document has no numbered rules.");
  if (rules.length > MAX_RULES) throw new PolicyError(`The document has too many rules (at most ${MAX_RULES}).`);
  return rules;
}

// "returns.md" + "3. Opened items ..." reads better to the model, and to the embedder.
export const passageText = (name: string, content: string) =>
  `${name.replace(/\.md$/, "").replaceAll("-", " ")}: ${content.replace(/^\d+\.\s+/, "")}`;

const vectorText = (v: number[]) => `[${v.join(",")}]`;

// null when there is no document with this name yet.
export async function documentVersion(query: Query, orgId: string, name: string): Promise<{ saved_at: string; rules: number } | null> {
  const [row] = await query(
    `select d.updated_at::text as saved_at, count(p.line)::int as rules
     from public.policy_documents d
     left join public.policy_passages p on p.org_id = d.org_id and p.document_id = d.id
     where d.org_id = $1 and d.name = $2
     group by d.id, d.updated_at`,
    [orgId, name],
  );
  return row ? { saved_at: String(row.saved_at), rules: Number(row.rules) } : null;
}

// Replaces any earlier version of the document. Call inside ONE transaction.
export async function saveDocument(
  query: Query,
  orgId: string,
  doc: { name: string; rules: Rule[]; vectors: number[][]; model: string; userId: string },
): Promise<void> {
  const [row] = await query(
    `insert into public.policy_documents (org_id, name, updated_by) values ($1, $2, $3)
     on conflict (org_id, name) do update set updated_at = now(), updated_by = excluded.updated_by
     returning id::int as id`,
    [orgId, doc.name, doc.userId],
  );
  await query("delete from public.policy_passages where org_id = $1 and document_id = $2", [orgId, row.id]);
  for (const [i, rule] of doc.rules.entries()) {
    await query(
      `insert into public.policy_passages (org_id, document_id, line, content, embedding, model)
       values ($1, $2, $3, $4, $5::vector, $6)`,
      [orgId, row.id, rule.line, rule.content, vectorText(doc.vectors[i]), doc.model],
    );
  }
}

// The HNSW index is shared by all companies and filters afterwards, so on a large table it
// could return fewer than 3 of this company's rows. Iterative scans (pgvector 0.8+) keep
// looking until enough rows pass the filter. Call inside the search transaction.
export const ITERATIVE_SCAN_SQL = "select set_config('hnsw.iterative_scan', 'strict_order', true)";

export const PASSAGE_SEARCH_SQL = `select d.name as document, p.line::int as line, p.content,
       (1 - (p.embedding <=> $2::vector))::float8 as similarity
from public.policy_passages p
join public.policy_documents d on d.org_id = p.org_id and d.id = p.document_id
where p.org_id = $1 and p.model = $3
order by p.embedding <=> $2::vector
limit ${TOP_K}`;

export const PRODUCT_SEARCH_SQL = `select name as product, description, list_price::float8 as list_price,
       (1 - (description_embedding <=> $2::vector))::float8 as similarity
from public.products
where org_id = $1 and description_model = $3 and description_embedding is not null
order by description_embedding <=> $2::vector
limit $4`;

const round = <T extends { similarity: number }>(row: T): T => ({ ...row, similarity: Math.round(row.similarity * 1000) / 1000 });

// The nearest rows always exist, even for nonsense, so anything below the threshold is dropped.
export async function searchPassages(query: Query, orgId: string, vector: number[], model: string, threshold: number): Promise<Passage[]> {
  await query(ITERATIVE_SCAN_SQL);
  const rows = (await query(PASSAGE_SEARCH_SQL, [orgId, vectorText(vector), model])) as Passage[];
  return rows.filter((r) => r.similarity >= threshold).map(round);
}

export async function searchProducts(query: Query, orgId: string, vector: number[], model: string, threshold: number, limit: number): Promise<ProductHit[]> {
  await query(ITERATIVE_SCAN_SQL);
  const rows = (await query(PRODUCT_SEARCH_SQL, [orgId, vectorText(vector), model, limit])) as ProductHit[];
  return rows.filter((r) => r.similarity >= threshold).map(round);
}

// Embeds product descriptions for one company. The embedding happens outside any transaction
// in the caller; this only writes.
export async function saveProductVector(query: Query, orgId: string, id: number, vector: number[], model: string): Promise<void> {
  await query(
    "update public.products set description_embedding = $3::vector, description_model = $4 where org_id = $1 and id = $2",
    [orgId, id, vectorText(vector), model],
  );
}
