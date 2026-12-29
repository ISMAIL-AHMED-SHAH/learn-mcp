// Per-company settings: read by everybody, changed only by admins, and only in their own company.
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

const DEFAULTS = { currency: "PKR", approval_limit: 50_000, time_zone: "Asia/Karachi" };

describe("reading", () => {
  it("any member sees them until an admin changes something", async () => {
    for (const who of [alice, bob, erin, frank]) {
      expect((await callTool(who, "get_company_settings")).structuredContent).toEqual(DEFAULTS);
    }
  });
});

describe("changing", () => {
  it("an admin changes only what they name, and every member sees it at once", async () => {
    await callTool(bob, "get_company_settings");
    const r = await callTool(alice, "update_company_settings", { currency: "EUR", approval_limit: 2500 });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ currency: "EUR", approval_limit: 2500, time_zone: "Asia/Karachi" });
    expect((await callTool(bob, "get_company_settings")).structuredContent).toEqual(r.structuredContent);
    const again = await callTool(alice, "update_company_settings", { time_zone: "Europe/Berlin" });
    expect(again.structuredContent).toEqual({ currency: "EUR", approval_limit: 2500, time_zone: "Europe/Berlin" });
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
    for (const args of [{ currency: "eur" }, { currency: "EURO" }, { time_zone: "Mars/Base" }, { approval_limit: -1 }, { approval_limit: 1.234 }, {}]) {
      const { body } = await call(alice, "tools/call", { name: "update_company_settings", arguments: args });
      expect(Boolean(body.error) || body.result?.isError === true, JSON.stringify(args)).toBe(true);
    }
    expect((await callTool(alice, "get_company_settings")).structuredContent!.currency).toBe("EUR");
  });
});

describe("two companies", () => {
  it("company A's change never reaches company E", async () => {
    expect((await callTool(erin, "get_company_settings")).structuredContent).toEqual(DEFAULTS); // E untouched by A's changes
    await callTool(erin, "update_company_settings", { currency: "GBP" });
    expect((await callTool(alice, "get_company_settings")).structuredContent!.currency).toBe("EUR");
    expect((await callTool(erin, "get_company_settings")).structuredContent!.currency).toBe("GBP");

  });

  it("the connector role can read and write only its own company's settings row", async () => {
    const asApp = (org: string, sql: string) => asCompany(world.app.query, org, sql);
    expect(await asApp(A, "select org_id from public.company_settings")).toEqual([{ org_id: A }]);
    await expect(asApp(A, `insert into public.company_settings (org_id) values ('${E}')`)).rejects.toThrow(/row-level security/);
    expect(await asApp(A, `update public.company_settings set currency = 'XXX' where org_id = '${E}' returning 1`)).toEqual([]);
    await expect(asApp(A, "delete from public.company_settings")).rejects.toThrow(/permission denied/);
  });
});
