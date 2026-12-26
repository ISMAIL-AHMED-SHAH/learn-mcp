// How the evals and the oracle comparison reach the deployed server: as a test user, over MCP, like any app.
// The tokens come from scripts/login.mjs.
import fs from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export const TOKENS_FILE = ".dev.vars.tokens"; // git-ignored, like every .dev.vars.* file

export function readTokens() {
  return fs.existsSync(TOKENS_FILE) ? JSON.parse(fs.readFileSync(TOKENS_FILE, "utf8")) : {};
}

export function saveToken(user, server, answer) {
  const saved = { server, token: answer.access_token, expiresAt: Date.now() + (answer.expires_in ?? 3600) * 1000 };
  fs.writeFileSync(TOKENS_FILE, JSON.stringify({ ...readTokens(), [user]: saved }), { mode: 0o600 });
  return saved;
}

export function tokenOf(user) {
  const saved = readTokens()[user];
  if (!saved) throw new Error(`Nobody is signed in as "${user}". Run: node scripts/login.mjs ${user}`);
  if (saved.expiresAt < Date.now() + 60_000) throw new Error(`The sign-in of "${user}" has ended. Run: node scripts/login.mjs ${user}`);
  return saved;
}

export async function connectAs(user) {
  const { server, token } = tokenOf(user);
  const client = new Client({ name: "learn-mcp-step-18-checks", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(server), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}
