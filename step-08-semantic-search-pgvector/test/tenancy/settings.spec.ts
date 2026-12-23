// Per-company settings: stored in each company's own database, cached in KV under a
// company-scoped key, changed only by admins.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, callTool } from "../helpers";
import { asCompany } from "../helpers.db";
import { A, alice, bob, E, erin, frank, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "./world";

let world: World;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
});
afterAll(() => teardownTenancyData(world));

const kvKeys = async () => (await env.SETTINGS_CACHE.list({ prefix: "org:" })).keys.map((k) => k.name).sort();
const DEFAULTS = { currency: "USD", fiscal_year_start_month: 1, sales_threshold: 1000 };

describe("reading", () => {
  it("any member sees the defaults until an admin changes something", async () => {
    for (const who of [alice, bob, erin, frank]) {
      expect((await callTool(who, "get_company_settings")).structuredContent).toEqual(DEFAULTS);
    }
  });
});

describe("changing", () => {
  it("an admin changes only what they name, and every member sees it at once", async () => {
    await callTool(bob, "get_company_settings"); // fills A's cache with the old values
    const r = await callTool(alice, "update_company_settings", { currency: "EUR", sales_threshold: 2500 });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ currency: "EUR", fiscal_year_start_month: 1, sales_threshold: 2500 });
    expect((await callTool(bob, "get_company_settings")).structuredContent).toEqual(r.structuredContent); // cache was cleared
    const again = await callTool(alice, "update_company_settings", { fiscal_year_start_month: 7 });
    expect(again.structuredContent).toEqual({ currency: "EUR", fiscal_year_start_month: 7, sales_threshold: 2500 });
  });

  it("a member cannot change them, and nothing changes", async () => {
    const r = await callTool(bob, "update_company_settings", { currency: "JPY" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403 Forbidden");
    expect((await callTool(alice, "get_company_settings")).structuredContent!.currency).toBe("EUR");
  });

  it("a demoted admin loses the right on the next call", async () => {
    await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "userId" = ?2 AND "organizationId" = ?3').bind("member", "u-erin", E).run();
    try {
      const r = await callTool(erin, "update_company_settings", { currency: "GBP" });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toContain("403 Forbidden");
    } finally {
      await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "userId" = ?2 AND "organizationId" = ?3').bind("admin", "u-erin", E).run();
    }
  });

  it("bad values are refused with a message the model can act on", async () => {
    for (const args of [{ currency: "eur" }, { currency: "EURO" }, { fiscal_year_start_month: 13 }, { fiscal_year_start_month: 1.5 }, { sales_threshold: -1 }, {}]) {
      const { body } = await call(alice, "tools/call", { name: "update_company_settings", arguments: args });
      expect(Boolean(body.error) || body.result?.isError === true, JSON.stringify(args)).toBe(true);
    }
    expect((await callTool(alice, "get_company_settings")).structuredContent!.currency).toBe("EUR");
  });
});

describe("two companies, two databases", () => {
  it("company A's change never reaches company E, and each row is in its own database", async () => {
    expect((await callTool(erin, "get_company_settings")).structuredContent).toEqual(DEFAULTS); // E untouched by A's changes
    await callTool(erin, "update_company_settings", { currency: "GBP" });
    expect((await callTool(alice, "get_company_settings")).structuredContent!.currency).toBe("EUR");
    expect((await callTool(erin, "get_company_settings")).structuredContent!.currency).toBe("GBP");

    const rows = (db: World["shared"], org: string) =>
      asCompany(db.query, org, "select currency from public.company_settings where org_id = $1", [org]);
    expect(await rows(world.shared, A)).toEqual([{ currency: "EUR" }]);
    expect(await rows(world.dedicated, E)).toEqual([{ currency: "GBP" }]);
    expect(await rows(world.shared, E)).toEqual([]);
    expect(await rows(world.dedicated, A)).toEqual([]);
  });

  it("the connector role can read and write only its own company's settings row", async () => {
    const asApp = (org: string, sql: string) => asCompany(world.app.query, org, sql);
    expect(await asApp(A, "select org_id from public.company_settings")).toEqual([{ org_id: A }]);
    await expect(asApp(A, `insert into public.company_settings (org_id) values ('${E}')`)).rejects.toThrow(/row-level security/);
    expect(await asApp(A, `update public.company_settings set currency = 'XXX' where org_id = '${E}' returning 1`)).toEqual([]);
    await expect(asApp(A, "delete from public.company_settings")).rejects.toThrow(/permission denied/);
  });
});

describe("the KV cache", () => {
  it("every key starts with its own company, and each company has its own entry", async () => {
    await callTool(alice, "get_company_settings");
    await callTool(erin, "get_company_settings");
    const keys = await kvKeys();
    expect(keys).toEqual([`org:${A}:settings`, `org:${E}:settings`]);
    expect(JSON.parse((await env.SETTINGS_CACHE.get(`org:${A}:settings`))!).currency).toBe("EUR");
    expect(JSON.parse((await env.SETTINGS_CACHE.get(`org:${E}:settings`))!).currency).toBe("GBP");
  });

  it("an update clears only that company's entry", async () => {
    await callTool(alice, "get_company_settings");
    await callTool(erin, "get_company_settings");
    await callTool(alice, "update_company_settings", { sales_threshold: 4000 });
    expect(await kvKeys()).toEqual([`org:${E}:settings`]);
    expect((await callTool(alice, "get_company_settings")).structuredContent!.sales_threshold).toBe(4000);
  });

  it("a bad or foreign-looking cache entry is ignored and the database wins", async () => {
    await env.SETTINGS_CACHE.put(`org:${A}:settings`, JSON.stringify({ currency: "xx", fiscal_year_start_month: 99 }));
    expect((await callTool(alice, "get_company_settings")).structuredContent!.currency).toBe("EUR");
    await env.SETTINGS_CACHE.put(`org:${A}:settings`, "not json at all");
    expect((await callTool(alice, "get_company_settings")).structuredContent!.currency).toBe("EUR");
  });

  it("an entry written under company E's key is never served to company A", async () => {
    await env.SETTINGS_CACHE.put(`org:${E}:settings`, JSON.stringify({ currency: "JPY", fiscal_year_start_month: 4, sales_threshold: 1 }));
    await env.SETTINGS_CACHE.delete(`org:${A}:settings`);
    expect((await callTool(alice, "get_company_settings")).structuredContent!.currency).toBe("EUR");
    expect((await callTool(erin, "get_company_settings")).structuredContent!.currency).toBe("JPY"); // its own cache
  });
});
