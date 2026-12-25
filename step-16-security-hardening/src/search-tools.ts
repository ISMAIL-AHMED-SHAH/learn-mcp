// Search by meaning. No tool takes a company or user id: the company is the one in the token.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { confirm, confirmationToken } from "./confirm";
import { embed, modelFor, THRESHOLDS, type EmbedEnv } from "./embed";
import { isAdmin } from "./identity";
import {
  DOCUMENT_NAME, documentVersion, MAX_DOCUMENT_CHARS, passageText, PolicyError, saveDocument, searchPassages,
  searchProducts, splitRules,
} from "./policies";
import { limited } from "./rate-limit";
import { failure, forbidden } from "./results";
import type { TenantContext } from "./tenant";
import { asData, hasHidden, plainText } from "./text";

const NOT_COVERED =
  "No policy passage is close enough to this question. Tell the user that the company's policies do not cover it. Do not answer from general knowledge.";

const question = plainText(3, 500);

export function registerSearchTools(server: McpServer, tenant: TenantContext, env: EmbedEnv): void {
  const model = modelFor(env);
  const threshold = THRESHOLDS[model];
  const vectorOf = async (text: string) => (await embed(env, [text]))[0];

  server.registerTool(
    "search_sales_policy",
    {
      description:
        "Search your company's sales policies (discounts, returns, credit terms and other added documents) by meaning. Use it for any question about what is allowed. Returns up to 3 passages with document, line and similarity. Always cite the document and line you use, and use only a passage that really answers the question. If 'abstained' is true, or no passage answers it, say the policies don't cover it.",
      inputSchema: z.object({ question: question.describe("The policy question, in the user's own words") }),
      outputSchema: z.object({
        abstained: z.boolean(),
        message: z.string(),
        passages: z.array(z.object({ document: z.string(), line: z.number(), content: z.string(), similarity: z.number() })),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (input) => {
      const vector = await vectorOf(input.question);
      const passages = await tenant.inCompany((q) => searchPassages(q, tenant.orgId, vector, model, threshold));
      const abstained = passages.length === 0;
      const message = abstained ? NOT_COVERED : "Cite the document and line of every passage you use.";
      const found = passages.map((p) => `[${p.document} line ${p.line}, similarity ${p.similarity}] ${p.content}`).join("\n");
      const text = abstained ? message : `${message}\n${asData(found)}`;
      return { content: [{ type: "text" as const, text }], structuredContent: { abstained, message, passages } };
    },
  );

  server.registerTool(
    "find_products",
    {
      description:
        "Find your company's products by what they are for, not only by name (for example 'something for tired feet'). Searches product descriptions by meaning. Name the products you use from the result. An empty list means nothing fits: say so, do not invent a product.",
      inputSchema: z.object({
        need: question.describe("What the product should do, in plain words"),
        limit: z.number().int().min(1).max(10).default(3).describe("Most products to return"),
      }),
      outputSchema: z.object({
        products: z.array(z.object({ product: z.string(), description: z.string(), list_price: z.number(), similarity: z.number() })),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ need, limit }) => {
      const vector = await vectorOf(need);
      const products = await tenant.inCompany((q) => searchProducts(q, tenant.orgId, vector, model, threshold, limit));
      const text =
        products.length === 0
          ? "No product description is close enough to that need."
          : asData(products.map((p) => `- ${p.product} (${p.list_price}): ${p.description} [similarity ${p.similarity}]`).join("\n"));
      return { content: [{ type: "text" as const, text }], structuredContent: { products } };
    },
  );

  // Admin only, checked here in the handler with the role read for THIS request.
  server.registerTool(
    "add_policy_document",
    {
      description:
        "Add or replace one of your company's policy documents. Write one numbered rule per line ('1. ...'); lines starting with # are headings. A document with the same name is REPLACED completely. The user is asked to confirm, because everyone's answers come from it. Only company admins may use this.",
      inputSchema: z.strictObject({
        name: z.string().regex(DOCUMENT_NAME).describe("File-like name, for example 'warranty.md'"),
        content: z.string().min(1).max(MAX_DOCUMENT_CHARS).describe("The whole document"),
        confirmation_token: confirmationToken,
      }),
      outputSchema: z.object({ document: z.string(), passages: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    limited(tenant, async (input, ctx) => {
      const { name, content } = input;
      if (!isAdmin(tenant.role)) return forbidden("only company admins can add policy documents.");
      let rules;
      try {
        rules = splitRules(content);
      } catch (error) {
        if (!(error instanceof PolicyError)) throw error;
        return failure(error.message);
      }
      const hidden = rules.find((r) => hasHidden(r.content));
      if (hidden) return failure(`The rule on line ${hidden.line} contains characters that cannot be seen. Nothing was saved.`);
      const old = await tenant.inCompany((q) => documentVersion(q, tenant.orgId, name));
      const stop = await confirm(tenant, ctx, {
        tool: "add_policy_document", input, shown: old, type: name,
        happens: old
          ? `REPLACE the policy document ${name} (${old.rules} rules) with a new text of ${rules.length} rules. The old text cannot be brought back. Everyone's policy answers will come from the new one. It starts with: ${rules[0].content.slice(0, 200)}`
          : `Add the policy document ${name} with ${rules.length} rules. Everyone's policy answers will use it. It starts with: ${rules[0].content.slice(0, 200)}`,
      });
      if (stop) return stop;
      // Embed first, so the database transaction is not held open during the model call.
      const vectors = await embed(env, rules.map((r) => passageText(name, r.content)));
      await tenant.inCompany((q) => saveDocument(q, tenant.orgId, { name, rules, vectors, model, userId: tenant.userId }));
      return {
        content: [{ type: "text" as const, text: `Saved ${name}: ${rules.length} passage(s).` }],
        structuredContent: { document: name, passages: rules.length },
      };
    }),
  );
}
