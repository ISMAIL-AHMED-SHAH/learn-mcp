import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { alice, bob, call, callTool, carol, dave, setupAuthDb } from "./helpers";

beforeAll(setupAuthDb);

describe("sign-in on /mcp", () => {
  it("answers 401 with discovery info when there is no token, and the metadata it points to works", async () => {
    const res = await exports.default.fetch(
      new Request(`${env.BETTER_AUTH_URL}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(res.status).toBe(401);
    const challenge = res.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain("Bearer");
    const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
    expect(metadataUrl).toBeTruthy();

    const meta = await exports.default.fetch(new Request(metadataUrl as string));
    expect(meta.status).toBe(200);
    const doc = (await meta.json()) as { resource?: string; authorization_servers?: string[] };
    expect(doc.resource).toBe(`${env.BETTER_AUTH_URL}/mcp`);
    expect(doc.authorization_servers?.length).toBeGreaterThan(0);
  });

  it("refuses a token that is not tied to a company", async () => {
    expect((await call({ sub: "u-alice" }, "tools/list", {})).status).toBe(403);
  });

  it("refuses a company the user does not belong to", async () => {
    expect((await call({ sub: "u-carol", org_id: "test-a" }, "tools/list", {})).status).toBe(403);
  });
});

describe("roles", () => {
  it("lets an admin list company members, and only that company's members", async () => {
    const r = await callTool(alice, "list_company_members");
    expect(r.isError).toBeFalsy();
    const emails = (r.structuredContent?.members as { email: string }[]).map((m) => m.email);
    expect(emails).toContain("u-bob@example.com");
    expect(emails).not.toContain("u-carol@example.com");
  });

  it("refuses a member who calls the admin tool directly", async () => {
    const r = await callTool(bob, "list_company_members");
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403");
  });

  it("refuses a user who was removed from the company, on the very next call", async () => {
    expect((await call(dave, "tools/list", {})).status).toBe(200);
    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "id" = ?1').bind("m4").run();
    expect((await call(dave, "tools/list", {})).status).toBe(403);
  });

  it("applies a demotion on the next call", async () => {
    await env.AUTH_DB.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)')
      .bind("m5", "test-b", "u-bob", "admin", new Date().toISOString()).run();
    const bobInB = { sub: "u-bob", org_id: "test-b", azp: "test-client" };
    expect((await callTool(bobInB, "list_company_members")).isError).toBeFalsy();
    await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "id" = ?2').bind("member", "m5").run();
    expect((await callTool(bobInB, "list_company_members")).isError).toBe(true);
  });
});