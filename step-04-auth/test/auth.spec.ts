import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import schema from "../migrations/0001_auth.sql?raw";
import { isAllowedMetadataUrl, parseAllowedHosts } from "../src/cimd-fetch";
import { withIdentity } from "../src/index";

type ToolResult = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
};
type Claims = Record<string, unknown>;

const HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};
let nextId = 1;

function rpcRequest(method: string, params: Record<string, unknown>): Request {
  return new Request("https://example.com/mcp", {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
  });
}

async function parse(res: Response): Promise<{ result?: any; error?: any }> {
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  return JSON.parse(dataLine ? dataLine.slice(6) : text);
}

// Sends one MCP request through the real identity step (company from the verified claims,
// role read from the database). Only the token check itself is skipped.
async function call(claims: Claims, method: string, params: Record<string, unknown>) {
  const res = await withIdentity(rpcRequest(method, params), claims, env);
  return { status: res.status, body: await parse(res) };
}

async function callTool(claims: Claims, name: string, args: Record<string, unknown> = {}) {
  const { status, body } = await call(claims, "tools/call", { name, arguments: args });
  if (status !== 200 || !body.result) throw new Error(`Unexpected response ${status}: ${JSON.stringify(body)}`);
  return body.result as ToolResult;
}

const alice = { sub: "u-alice", org_id: "org-a", azp: "test-client" }; // admin of company A
const bob = { sub: "u-bob", org_id: "org-a", azp: "test-client" }; // member of company A
const carol = { sub: "u-carol", org_id: "org-b", azp: "test-client" }; // admin of company B

beforeAll(async () => {
  for (const line of schema.split("\n").map((l) => l.trim()).filter(Boolean)) {
    await env.AUTH_DB.prepare(line).run();
  }
  const now = new Date().toISOString();
  const run = (sql: string, ...v: unknown[]) => env.AUTH_DB.prepare(sql).bind(...v).run();
  for (const [id, name] of [["u-alice", "Alice"], ["u-bob", "Bob"], ["u-carol", "Carol"], ["u-dave", "Dave"]]) {
    await run(
      'INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES (?1,?2,?3,0,?4,?4)',
      id, name, `${id}@example.com`, now,
    );
  }
  for (const [id, name] of [["org-a", "Company A"], ["org-b", "Company B"]]) {
    await run('INSERT INTO "organization" ("id","name","slug","createdAt") VALUES (?1,?2,?3,?4)', id, name, id, now);
  }
  for (const [id, org, user, role] of [
    ["m1", "org-a", "u-alice", "admin"],
    ["m2", "org-a", "u-bob", "member"],
    ["m3", "org-b", "u-carol", "admin"],
    ["m4", "org-a", "u-dave", "member"],
  ]) {
    await run('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)', id, org, user, role, now);
  }
});

describe("sign-in on /mcp", () => {
  it("answers 401 with discovery info when there is no token, and the metadata it points to works", async () => {
    const res = await exports.default.fetch(
      new Request("https://learn-mcp-step-04.smile-mcp.workers.dev/mcp", {
        method: "POST",
        headers: HEADERS,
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
    const r = await call({ sub: "u-alice" }, "tools/list", {});
    expect(r.status).toBe(403);
  });

  it("refuses a company the user does not belong to", async () => {
    const r = await call({ sub: "u-carol", org_id: "org-a" }, "tools/list", {});
    expect(r.status).toBe(403);
  });
});

describe("notes are per user and per company", () => {
  it("keeps one user's notes from another user in the same company", async () => {
    const made = await callTool(alice, "create_note", { content: "alice secret" });
    const id = made.structuredContent?.id as string;

    const bobList = await callTool(bob, "list_notes");
    expect((bobList.structuredContent?.notes as { id: string }[]).map((n) => n.id)).not.toContain(id);

    const bobGet = await callTool(bob, "get_note", { id });
    expect(bobGet.isError).toBe(true);

    const bobDelete = await callTool(bob, "delete_note", { id });
    expect(bobDelete.isError).toBe(true);
    expect((await callTool(alice, "get_note", { id })).isError).toBeFalsy();
  });

  it("keeps one company's notes from another company", async () => {
    const made = await callTool(alice, "create_note", { content: "company A note" });
    const id = made.structuredContent?.id as string;
    expect((await callTool(carol, "get_note", { id })).isError).toBe(true);
    const list = await callTool(carol, "list_notes");
    expect((list.structuredContent?.notes as { id: string }[]).map((n) => n.id)).not.toContain(id);
  });

  it("shows a user only their own notes as resources", async () => {
    const made = await callTool(bob, "create_note", { content: "bob resource note" });
    const id = made.structuredContent?.id as string;
    const mine = await call(bob, "resources/list", {});
    const aliceView = await call(alice, "resources/list", {});
    expect(JSON.stringify(mine.body.result)).toContain(`note://${id}`);
    expect(JSON.stringify(aliceView.body.result)).not.toContain(`note://${id}`);
  });

  it("handles 20 concurrent create_note calls, each keeping its own text", async () => {
    const texts = Array.from({ length: 20 }, (_, i) => `note-for-User${i + 1}-end`);
    const results = await Promise.all(texts.map((content) => callTool(dave, "create_note", { content })));
    results.forEach((r, i) => expect(r.structuredContent?.content).toBe(texts[i]));
    expect(new Set(results.map((r) => r.structuredContent?.id)).size).toBe(20);
  });
});

const dave = { sub: "u-dave", org_id: "org-a", azp: "test-client" };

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
      .bind("m5", "org-b", "u-bob", "admin", new Date().toISOString()).run();
    const bobInB = { sub: "u-bob", org_id: "org-b", azp: "test-client" };
    expect((await callTool(bobInB, "list_company_members")).isError).toBeFalsy();
    await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ?1 WHERE "id" = ?2').bind("member", "m5").run();
    expect((await callTool(bobInB, "list_company_members")).isError).toBe(true);
  });
});

describe("client metadata allowlist", () => {
  const hosts = parseAllowedHosts("chatgpt.com, claude.ai");
  it("accepts https documents on an allowed host", () => {
    expect(isAllowedMetadataUrl("https://chatgpt.com/oauth/client.json", hosts)).toBe(true);
  });
  it("refuses other hosts, plain http, ports, credentials and IP addresses", () => {
    for (const bad of [
      "https://evil.example/client.json",
      "http://chatgpt.com/oauth/client.json",
      "https://chatgpt.com:8443/oauth/client.json",
      "https://user:pw@chatgpt.com/oauth/client.json",
      "https://127.0.0.1/client.json",
      "https://169.254.169.254/latest/meta-data",
      "https://chatgpt.com.evil.example/client.json",
      "not a url",
    ]) {
      expect(isAllowedMetadataUrl(bad, hosts)).toBe(false);
    }
  });
});