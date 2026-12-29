// Every screen is linked, self-contained, free of company data, and fed only with the
// signed-in company's rows. How the pages LOOK is checked with `npm run preview:widgets`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeCompany, seedCompany } from "../src/seed";
import { axisTicks } from "../widgets/library/Chart";
import { alice, call, callTool, carol, setupAuthDb } from "./helpers";
import { openDb, ownerUrl } from "./helpers.db";

let owner: Awaited<ReturnType<typeof openDb>>;

beforeAll(async () => {
  await setupAuthDb();
  owner = await openDb(ownerUrl());
  await seedCompany(owner.query, "test-a");
  await seedCompany(owner.query, "test-b");
});
afterAll(async () => {
  await removeCompany(owner.query, "test-a");
  await removeCompany(owner.query, "test-b");
});

type Listed = { name: string; _meta?: { ui?: { resourceUri?: string } } };
const LINKS: Record<string, string> = {
  show_inventory_dashboard: "ui://stockroom/dashboard.html",
  show_stock: "ui://stockroom/stock-table.html",
  open_reorder_form: "ui://stockroom/reorder-form.html",
  ...Object.fromEntries(["show_purchase_order", "approve_purchase_order", "cancel_purchase_order", "mark_order_sent", "receive_delivery"].map((t) => [t, "ui://stockroom/purchase-order.html"])),
};
const read = async (who: typeof alice, uri: string) => (await call(who, "resources/read", { uri })).body.result.contents[0];

describe("the link from a tool to its screen", () => {
  it("eight tools name a screen, and no other tool does", async () => {
    const tools = (await call(alice, "tools/list", {})).body.result.tools as Listed[];
    const linked = tools.filter((t) => t._meta?.ui?.resourceUri).map((t) => [t.name, t._meta!.ui!.resourceUri]);
    expect(Object.fromEntries(linked)).toEqual(LINKS);
  });

  it("every named screen exists, as an MCP Apps page that needs nothing from outside", async () => {
    const listed = (await call(alice, "resources/list", {})).body.result.resources as { uri: string }[];
    expect(listed.map((r) => r.uri).sort()).toEqual([...new Set(Object.values(LINKS))].sort());
    for (const uri of Object.values(LINKS)) {
      const page = await read(alice, uri);
      expect(page.mimeType).toBe("text/html;profile=mcp-app");
      expect(page.text).toContain('id="root"');
      expect(page.text).not.toMatch(/<script[^>]+src=|<link[^>]+href=|@import/i);
    }
  });

  it("the page is the same for every company, so it can hold no company data", async () => {
    for (const uri of Object.values(LINKS)) expect((await read(carol, uri)).text).toBe((await read(alice, uri)).text);
  });

  it("gives a text answer for apps that show no screens", async () => {
    for (const [name, args] of [["show_stock", {}], ["show_inventory_dashboard", { blocks: ["kpis"] }], ["open_reorder_form", {}], ["show_purchase_order", { order_no: 1 }]] as const) {
      const r = await callTool(alice, name, args);
      expect(r.content[0].text.length, name).toBeGreaterThan(40);
      expect(r.structuredContent!.currency, name).toBe("PKR");
    }
  });
});

it("the axis covers the tallest bar with a few round steps", () => {
  expect(axisTicks(143_000)).toEqual([0, 50_000, 100_000, 150_000]);
  expect(axisTicks(3)).toEqual([0, 1, 2, 3]);
  expect(axisTicks(0)).toEqual([0, 1]);
});
