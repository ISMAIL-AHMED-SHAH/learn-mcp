import { env } from "cloudflare:workers";
import schema from "../migrations/0001_auth.sql?raw";
import { withIdentity } from "../src/index";

export type ToolResult = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Record<string, any>;
};
export type Claims = Record<string, unknown>;

const HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};
let nextId = 1;

export function rpcRequest(method: string, params: Record<string, unknown>): Request {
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
export async function call(claims: Claims, method: string, params: Record<string, unknown>) {
  const res = await withIdentity(rpcRequest(method, params), claims, env);
  return { status: res.status, body: await parse(res) };
}

// The same request the way a client on the 2026-07-28 protocol sends it. Only these answers carry
// ttlMs and cacheScope.
export async function callModern(
  claims: Claims, method: string, params: Record<string, unknown>, clientCapabilities: Record<string, unknown> = {},
) {
  const version = "2026-07-28";
  const request = rpcRequest(method, {
    ...params,
    _meta: {
      "io.modelcontextprotocol/protocolVersion": version,
      "io.modelcontextprotocol/clientInfo": { name: "tests", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": clientCapabilities,
    },
  });
  request.headers.set("mcp-protocol-version", version);
  request.headers.set("mcp-method", method);
  const name = params.uri ?? params.name ?? params.taskId;
  if (typeof name === "string") request.headers.set("mcp-name", name);
  const res = await withIdentity(request, claims, env);
  return { status: res.status, body: await parse(res) };
}

export async function callTool(claims: Claims, name: string, args: Record<string, unknown> = {}) {
  const { status, body } = await call(claims, "tools/call", { name, arguments: args });
  if (status !== 200 || !body.result) throw new Error(`Unexpected response ${status}: ${JSON.stringify(body)}`);
  return body.result as ToolResult;
}

export const alice = { sub: "u-alice", org_id: "test-a", azp: "test-client" }; // admin of company A
export const bob = { sub: "u-bob", org_id: "test-a", azp: "test-client" }; // member of company A
export const carol = { sub: "u-carol", org_id: "test-b", azp: "test-client" }; // admin of company B
export const dave = { sub: "u-dave", org_id: "test-a", azp: "test-client" }; // member of company A

// Creates the sign-in tables in the test D1 database and adds four people in two companies.
export async function setupAuthDb(): Promise<void> {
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
  for (const [id, name] of [["test-a", "Company A"], ["test-b", "Company B"]]) {
    await run('INSERT INTO "organization" ("id","name","slug","createdAt") VALUES (?1,?2,?3,?4)', id, name, id, now);
  }
  for (const [id, org, user, role] of [
    ["m1", "test-a", "u-alice", "admin"],
    ["m2", "test-a", "u-bob", "member"],
    ["m3", "test-b", "u-carol", "admin"],
    ["m4", "test-a", "u-dave", "member"],
  ]) {
    await run('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)', id, org, user, role, now);
  }
}