// Step 8: search by meaning stays inside the signed-in company. Every company gets the SAME
// rules with its own tag, so another company's passage would score exactly as high as its own:
// only the company filter and row-level security keep it out.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEmbedding, TEST_MODEL } from "../../src/embed";
import { saveProductVector } from "../../src/policies";
import { runnerFor } from "../../src/router";
import { call, callTool, type Claims } from "../helpers";
import { asCompany, ownerUrl } from "../helpers.db";
import {
  A, alice, B, bob, carol, connectorUrl, E, erin, setupTenancyAuth, setupTenancyData, settings, TAG,
  teardownTenancyData, type World,
} from "./world";

const DOC = (org: string) => `# Discounts\n1. New customers may get a discount of at most 10% ${TAG[org]}.\n2. Opened items can be returned within 14 days ${TAG[org]}.`;
const ASK = { question: "What discount may new customers get?" };
let world: World;

beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
  for (const [org, admin] of [[A, alice], [B, carol], [E, erin]] as const) {
    const saved = await callTool(admin, "add_policy_document", { name: "discounts.md", content: DOC(org) });
    expect(saved.structuredContent).toEqual({ document: "discounts.md", passages: 2 });
    const db = org === E ? world.dedicated : world.shared;
    const rows = await asCompany(db.query, org, "select id::int as id from public.products where org_id = $1 and name = 'Desk Lamp'", [org]);
    const text = `A light that brightens a desk ${TAG[org]}`;
    await asCompany(db.query, org, "update public.products set description = $2 where org_id = $1 and name = 'Desk Lamp'", [org, text]);
    await db.query("begin");
    await db.query("select set_config('app.tenant_id', $1, true)", [org]);
    await saveProductVector(db.query, org, Number(rows[0].id), testEmbedding(`Desk Lamp: ${text}`), TEST_MODEL);
    await db.query("commit");
  }
});
afterAll(() => teardownTenancyData(world));

async function onlyOwnRows(who: Claims, org: string) {
  const search = await callTool(who, "search_sales_policy", ASK);
  const passages = search.structuredContent!.passages as { content: string; line: number; document: string }[];
  expect(passages.length, "finds its own rule").toBeGreaterThan(0);
  for (const p of passages) expect(p.content).toContain(TAG[org]);
  expect(passages[0]).toMatchObject({ document: "discounts.md", line: 2 });
  const found = await callTool(who, "find_products", { need: "a light to brighten my desk", limit: 10 });
  const products = found.structuredContent!.products as { description: string }[];
  expect(products.length).toBeGreaterThan(0);
  for (const p of products) expect(p.description).toContain(TAG[org]);
}

describe("search never returns another company's rows", () => {
  it("as the connector role (row-level security and the query filter)", async () => {
    settings.DEV_DATABASE_URL = connectorUrl;
    await onlyOwnRows(alice, A);
    await onlyOwnRows(carol, B);
    await onlyOwnRows(erin, E);
  });

  it("with row-level security bypassed (the query filter alone)", async () => {
    settings.DEV_DATABASE_URL = ownerUrl();
    try {
      await onlyOwnRows(alice, A);
      await onlyOwnRows(carol, B);
    } finally {
      settings.DEV_DATABASE_URL = connectorUrl;
    }
  });

  it("with no filter at all (row-level security alone)", async () => {
    const run = runnerFor(env, A, { tier: "shared", binding: "HYPERDRIVE" });
    for (const table of ["policy_documents", "policy_passages"]) {
      const rows = await run((q) => q(`select distinct org_id from public.${table}`));
      expect(rows.map((r) => r.org_id), table).toEqual([A]);
    }
  });

  it("a company cannot write a passage for another company", async () => {
    const run = runnerFor(env, A, { tier: "shared", binding: "HYPERDRIVE" });
    await expect(run((q) => q("insert into public.policy_documents (org_id, name) values ($1, 'x.md')", [B]))).rejects.toThrow();
  });
});

describe("cite or abstain", () => {
  it("abstains on a question the documents do not cover", async () => {
    const r = await callTool(alice, "search_sales_policy", { question: "Which wine pairs well with salmon?" });
    expect(r.structuredContent).toMatchObject({ abstained: true, passages: [] });
    expect(r.content[0].text).toContain("do not cover");
  });
  it("finds no product when nothing fits", async () => {
    const r = await callTool(alice, "find_products", { need: "grilled salmon recipe" });
    expect(r.structuredContent).toMatchObject({ products: [] });
  });
});

describe("add_policy_document", () => {
  it("refuses a member and changes nothing", async () => {
    const r = await callTool(bob, "add_policy_document", { name: "discounts.md", content: "1. Everything is free." });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403");
    await onlyOwnRows(alice, A);
  });

  it("replaces the previous version", async () => {
    await callTool(alice, "add_policy_document", { name: "warranty.md", content: "1. The warranty lasts one year." });
    await callTool(alice, "add_policy_document", { name: "warranty.md", content: "1. The warranty lasts two years." });
    const r = await callTool(alice, "search_sales_policy", { question: "How long does the warranty last?" });
    const hits = (r.structuredContent!.passages as { document: string; content: string }[]).filter((p) => p.document === "warranty.md");
    expect(hits.map((h) => h.content)).toEqual(["1. The warranty lasts two years."]);
  });

  it("gives a clear error for a document that is too large or not numbered", async () => {
    const many = Array.from({ length: 101 }, (_, i) => `${i + 1}. Rule.`).join("\n");
    for (const [content, words] of [[many, "too many rules"], ["just a paragraph", "not a numbered rule"]]) {
      const r = await callTool(alice, "add_policy_document", { name: "big.md", content });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toContain(words);
    }
    const huge = await call(alice, "tools/call", { name: "add_policy_document", arguments: { name: "big.md", content: "1. x".repeat(6000) } });
    expect(Boolean(huge.body.error) || huge.body.result?.isError === true).toBe(true);
  });
});
