// The draft tools end to end: built over several calls, saved once, never lost.
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { removeCompany, seedCompany } from "../src/seed";
import { userStateOf } from "../src/tenant";
import { alice, bob, callTool, carol, setupAuthDb } from "./helpers";
import { asCompany, openDb, ownerUrl } from "./helpers.db";

let owner: Awaited<ReturnType<typeof openDb>>;
const email = "ayesha.khan@example.com";
const stapler = { items: [{ product: "Stapler", quantity: 1 }] };
const inA = (sql: string) => asCompany(owner.query, "test-a", sql);
const orders = async () => Number((await inA("select count(*)::int as n from public.orders where org_id = 'test-a'"))[0].n);
const aliceState = () => userStateOf(env, { orgId: alice.org_id, userId: alice.sub });

beforeAll(async () => {
  await setupAuthDb();
  owner = await openDb(ownerUrl());
});
beforeEach(async () => {
  await seedCompany(owner.query, "test-a");
  await seedCompany(owner.query, "test-b");
});
afterAll(async () => {
  await removeCompany(owner.query, "test-a");
  await removeCompany(owner.query, "test-b");
});

describe("building and submitting", () => {
  it("builds over several calls, then saves one order at catalog prices and empties the draft", async () => {
    const before = await orders();
    const start = await callTool(alice, "add_to_draft", { customer_email: email.toUpperCase() });
    expect(start.structuredContent).toMatchObject({ customer: "Ayesha Khan", customer_email: email, problems: ["No products yet."] });
    await callTool(alice, "add_to_draft", { items: [{ product: "desk lamp", quantity: 2 }] });
    await callTool(alice, "add_to_draft", stapler);
    const view = await callTool(alice, "view_draft");
    expect(view.structuredContent).toMatchObject({
      has_draft: true, total: 5220, problems: [],
      items: [{ product: "Desk Lamp", quantity: 2 }, { product: "Stapler", quantity: 1 }],
    });
    expect(view.content[0].text).toContain("NOT saved");
    expect(await orders()).toBe(before);

    const saved = await callTool(alice, "submit_draft");
    expect(saved.isError).toBeFalsy();
    expect(saved.structuredContent!.order).toMatchObject({ total: 5220, customer_email: email });
    expect(await orders()).toBe(before + 1);
    expect((await callTool(alice, "view_draft")).structuredContent!.has_draft).toBe(false);
    expect((await callTool(alice, "submit_draft")).content[0].text).toContain("no draft to submit");
    expect(await orders()).toBe(before + 1);
  });

  it("refuses unknown names and doubled lines without changing the draft", async () => {
    await callTool(alice, "add_to_draft", stapler);
    for (const change of [
      { customer_email: "nobody@example.com" },
      { items: [{ product: "Desk Lamp", quantity: 1 }, { product: "No Such Thing", quantity: 1 }] },
      { items: [{ product: "Desk Lamp", quantity: 1 }, { product: "desk lamp", quantity: 2 }] },
    ]) {
      expect((await callTool(alice, "add_to_draft", change)).isError, JSON.stringify(change)).toBe(true);
    }
    expect((await callTool(alice, "view_draft")).structuredContent!.items).toHaveLength(1);
  });

  it("does not submit an incomplete draft, and leaves it open for changes", async () => {
    await callTool(alice, "add_to_draft", stapler);
    const r = await callTool(alice, "submit_draft");
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("No customer yet.");
    expect((await callTool(alice, "add_to_draft", { customer_email: email })).structuredContent!.problems).toEqual([]);
  });

  it("clears only the caller's own draft", async () => {
    for (const who of [alice, bob, carol]) await callTool(who, "add_to_draft", stapler);
    expect((await callTool(alice, "clear_draft")).structuredContent!.cleared).toBe(true);
    expect((await callTool(alice, "view_draft")).structuredContent!.has_draft).toBe(false);
    for (const who of [bob, carol]) expect((await callTool(who, "view_draft")).structuredContent!.has_draft).toBe(true);
  });
});

describe("when something goes wrong during a submit", () => {
  const ready = () => callTool(alice, "add_to_draft", { customer_email: email, ...stapler });

  it("saved, but the draft was not cleared: the retry returns the same order", async () => {
    const before = await orders();
    await ready();
    const { id, ...draft } = (await aliceState().getDraft())!;
    const first = await callTool(alice, "submit_draft");
    // Put the draft back as it was in the middle of the submit: the clear never happened.
    await runInDurableObject(aliceState(), (_o, state) => state.storage.kv.put("draft", { ...draft, id, submitting: true }));
    const retry = await callTool(alice, "submit_draft");
    expect(retry.structuredContent).toEqual(first.structuredContent);
    expect(await orders()).toBe(before + 1);
    expect(await aliceState().getDraft()).toBeNull();
  });

  it("five submits at the same moment save one order", async () => {
    const before = await orders();
    await ready();
    const results = await Promise.all(Array.from({ length: 5 }, () => callTool(alice, "submit_draft")));
    const ids = results.filter((r) => !r.isError).map((r) => r.structuredContent!.order.order_id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(1);
    expect(await orders()).toBe(before + 1);
  });

  it("the database failed: the draft is kept and locked, and a new submit saves it", async () => {
    const before = await orders();
    await ready();
    await owner.query("revoke insert on public.order_items from stockroom_app");
    try {
      const r = await callTool(alice, "submit_draft");
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toContain("Call submit_draft again");
      expect((await callTool(alice, "add_to_draft", stapler)).content[0].text).toContain("being submitted");
    } finally {
      await owner.query("grant insert on public.order_items to stockroom_app");
    }
    expect(await orders()).toBe(before);
    expect((await callTool(alice, "submit_draft")).isError).toBeFalsy();
    expect(await orders()).toBe(before + 1);
  });

  it("a product left the catalog: says so, and the line can be taken out", async () => {
    await callTool(alice, "add_to_draft", { customer_email: email, items: [{ product: "Stapler", quantity: 1 }, { product: "Desk Lamp", quantity: 1 }] });
    await inA("update public.products set name = 'Old Stapler' where org_id = 'test-a' and name = 'Stapler'");
    const r = await callTool(alice, "submit_draft");
    expect(r.content[0].text).toContain('"Stapler" is no longer in the catalog');
    await callTool(alice, "add_to_draft", { items: [{ product: "Stapler", quantity: 0 }] });
    expect((await callTool(alice, "submit_draft")).isError).toBeFalsy();
  });
});
