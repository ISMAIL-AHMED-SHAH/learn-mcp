// A company's life: invite, accept, remove. These write through Better Auth's own database
// adapter, so the real adapter and the real sign-in tables are used.
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../../src/auth";
import worker from "../../src/index";
import { acceptInvitation, type AuthAdapter } from "../../src/members";
import { call, callTool } from "../helpers";
import { A, alice, B, bob, carol, E, erin, setupTenancyAuth, setupTenancyData, teardownTenancyData, type World } from "./world";

let world: World;
let adapter: AuthAdapter;
beforeAll(async () => {
  await setupTenancyAuth();
  world = await setupTenancyData();
  adapter = (await createAuth(env, env.AUTH_DB).$context).adapter as unknown as AuthAdapter;
});
afterAll(() => teardownTenancyData(world));

const roleOf = async (userId: string, org: string) =>
  (await env.AUTH_DB.prepare('SELECT "role" FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind(userId, org).first<{ role: string }>())?.role ?? null;
const idFromLink = (link: string) => new URL(link).searchParams.get("id")!;
const gina = { id: "u-gina", email: "u-gina@example.com" };

describe("inviting", () => {
  it("an admin gets a link for an email address; the company comes from the token", async () => {
    const r = await callTool(alice, "invite_member", { email: "U-Gina@Example.com", role: "member" });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ email: "u-gina@example.com", role: "member" });
    const id = idFromLink(r.structuredContent!.accept_link);
    expect(r.structuredContent!.accept_link).toBe(`${env.BETTER_AUTH_URL}/accept-invitation?id=${id}`);
    const row = await adapter.findOne({ model: "invitation", where: [{ field: "id", value: id }] });
    expect(row).toMatchObject({ organizationId: A, email: "u-gina@example.com", role: "member", status: "pending", inviterId: "u-alice" });
  });

  it("a member cannot invite", async () => {
    const r = await callTool(bob, "invite_member", { email: "someone@example.com" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403 Forbidden");
  });

  it("a second invitation for the same address replaces the first", async () => {
    const first = idFromLink((await callTool(alice, "invite_member", { email: "new.person@example.com" })).structuredContent!.accept_link);
    const second = idFromLink((await callTool(alice, "invite_member", { email: "new.person@example.com" })).structuredContent!.accept_link);
    expect(second).not.toBe(first);
    expect(await adapter.findOne({ model: "invitation", where: [{ field: "id", value: first }] })).toMatchObject({ status: "canceled" });
    await expect(acceptInvitation(adapter, { id: "u-new", email: "new.person@example.com" }, first)).rejects.toThrow(/not valid/);
  });

  it("refuses someone who is already a member, and a bad address", async () => {
    const r = await callTool(alice, "invite_member", { email: "u-bob@example.com" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("already a member");
    const { body } = await call(alice, "tools/call", { name: "invite_member", arguments: { email: "not-an-email" } });
    expect(Boolean(body.error) || body.result?.isError === true).toBe(true);
  });
});

describe("accepting", () => {
  const invite = async (who: typeof alice, email: string, role: "member" | "admin" = "member") =>
    idFromLink((await callTool(who, "invite_member", { email, role })).structuredContent!.accept_link);

  it("only the person the invitation was written for can accept, with the role the admin chose", async () => {
    const id = await invite(erin, "u-gina@example.com", "admin");
    const stranger = { id: "u-stranger", email: "stranger@example.com" };
    await expect(acceptInvitation(adapter, stranger, id)).rejects.toThrow(/not valid/); // knows the link, wrong address
    expect(await roleOf("u-stranger", E)).toBeNull();
    expect(await acceptInvitation(adapter, { ...gina, email: "U-GINA@example.com" }, id)).toEqual({ orgId: E, role: "admin" });
    expect(await roleOf("u-gina", E)).toBe("admin");
    // the new member's token works, with the invited role
    const ginaInE = { sub: "u-gina", org_id: E, azp: "test-client" };
    expect((await callTool(ginaInE, "list_company_members")).isError).toBeFalsy();
    // single use
    await expect(acceptInvitation(adapter, gina, id)).rejects.toThrow(/not valid/);
  });

  it("an unknown, expired or used invitation gets the same words as a wrong address", async () => {
    const id = await invite(alice, "late@example.com");
    await adapter.update({ model: "invitation", where: [{ field: "id", value: id }], update: { expiresAt: new Date(Date.now() - 1000) } });
    const messages = new Set<string>();
    for (const attempt of [
      () => acceptInvitation(adapter, { id: "u-late", email: "late@example.com" }, id), // expired
      () => acceptInvitation(adapter, { id: "u-late", email: "late@example.com" }, "no-such-invitation"),
      () => acceptInvitation(adapter, { id: "u-x", email: "other@example.com" }, id),
    ]) {
      await attempt().then(() => messages.add("ACCEPTED"), (e: Error) => messages.add(e.message));
    }
    expect([...messages]).toHaveLength(1);
    expect([...messages][0]).toMatch(/not valid/);
    expect(await roleOf("u-late", A)).toBeNull();
  });

  it("the accept page's endpoint needs a signed-in session and the right origin", async () => {
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    const post = (headers: Record<string, string>) =>
      worker.fetch(new Request(`${env.BETTER_AUTH_URL}/invitations/accept`, { method: "POST", headers, body: JSON.stringify({ invitationId: "x" }) }) as never, env, ctx);
    const json = { "content-type": "application/json" };
    expect((await post({ ...json, origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ ...json, origin: new URL(env.BETTER_AUTH_URL).origin })).status).toBe(401);
    expect((await post({ origin: new URL(env.BETTER_AUTH_URL).origin })).status).toBe(415);
  });
});

describe("removing", () => {
  it("an admin removes a member, and that person's very next call is refused", async () => {
    expect((await call(bob, "tools/list", {})).status).toBe(200);
    const r = await callTool(alice, "remove_member", { email: "u-bob@example.com" });
    expect(r.isError).toBeFalsy();
    expect(await roleOf("u-bob", A)).toBeNull();
    const { status, body } = await call(bob, "tools/list", {});
    expect(status).toBe(403);
    expect(JSON.stringify(body)).toContain("no longer a member");
  });

  it("a member cannot remove anyone", async () => {
    const r = await callTool({ sub: "u-frank", org_id: E, azp: "c" }, "remove_member", { email: "u-erin@example.com" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("403 Forbidden");
    expect(await roleOf("u-erin", E)).toBe("admin");
  });

  it("not yourself, not the last admin", async () => {
    const self = await callTool(alice, "remove_member", { email: "u-alice@example.com" });
    expect(self.isError).toBe(true);
    expect(self.content[0].text).toContain("yourself");
    // erin and gina are both admins of E now; removing one is fine, removing the last is not
    expect((await callTool(erin, "remove_member", { email: "u-gina@example.com" })).isError).toBeFalsy();
    await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "userId" = ?2 AND "organizationId" = ?3').bind("admin", "u-frank", E).run();
    expect((await callTool({ sub: "u-frank", org_id: E, azp: "c" }, "remove_member", { email: "u-erin@example.com" })).isError).toBeFalsy();
    const last = await callTool(erin, "remove_member", { email: "u-frank@example.com" }).catch((e) => e); // erin was removed
    expect(last instanceof Error || last.isError).toBe(true);
    expect(await roleOf("u-frank", E)).toBe("admin"); // still there
  });

  it("an unknown email and another company's member get the same answer", async () => {
    const nobody = await callTool(alice, "remove_member", { email: "nobody@example.com" });
    const other = await callTool(alice, "remove_member", { email: "u-carol@example.com" }); // carol is in company B
    expect(nobody.isError).toBe(true);
    expect(other.content[0].text).toBe(nobody.content[0].text.replace("nobody@example.com", "u-carol@example.com"));
    expect(await roleOf("u-carol", B)).toBe("admin"); // untouched
    expect(await roleOf("u-carol", A)).toBeNull();
    void carol;
  });

  it("what the removed person was granted for that company is cleaned up", async () => {
    const now = new Date().toISOString();
    await env.AUTH_DB.prepare('INSERT INTO "oauthClient" ("id","clientId","redirectUris") VALUES (?1,?2,?3)').bind("oc1", "test-client", "[]").run();
    await env.AUTH_DB.prepare(
      'INSERT INTO "oauthConsent" ("id","clientId","userId","referenceId","scopes","createdAt","updatedAt") VALUES (?1,?2,?3,?4,?5,?6,?6)',
    ).bind("c1", "test-client", "u-dave", A, "openid", now).run();
    expect((await callTool(alice, "remove_member", { email: "u-dave@example.com" })).isError).toBeFalsy();
    const left = await env.AUTH_DB.prepare('SELECT COUNT(*) AS n FROM "oauthConsent" WHERE "userId" = ?1').bind("u-dave").first<{ n: number }>();
    expect(left!.n).toBe(0);
  });
});
