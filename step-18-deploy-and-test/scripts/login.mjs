// Signs a TEST user in for the evals and the oracle comparison, the way an app does it: your browser opens, YOU
// type the password there, choose the company and press Allow. This program only gets the token, which works for
// about an hour, and keeps it in .dev.vars.tokens (git-ignored). It never sees the password.
//
//   node scripts/login.mjs a          test user of company A
//   node scripts/login.mjs b          test user of company B
//   node scripts/login.mjs a --server http://localhost:8787        the local server
//
// The server lets only known apps connect. verification/checks-client/ makes this program one of them (SETUP.md, section 6).
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import { readTokens, TOKENS_FILE } from "./mcp.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--server");
const base = (at >= 0 ? args.splice(at, 2)[1] : "https://learn-mcp-step-18.smile-mcp.workers.dev").replace(/\/$/, "");
const user = args[0];
if (!["a", "b"].includes(user)) throw new Error("Usage: node scripts/login.mjs a|b [--server <url>]");

const CLIENT_ID = "learn-mcp-step-18-checks"; // verification/checks-client/
const REDIRECT = "http://127.0.0.1:8976/callback";
const random = () => randomBytes(32).toString("base64url");
const [verifier, state] = [random(), random()];

const resource = `${base}/mcp`;
const url = new URL(`${base}/api/auth/oauth2/authorize`);
url.search = new URLSearchParams({
  response_type: "code", client_id: CLIENT_ID, redirect_uri: REDIRECT, state, resource,
  // Reading only. So a mistake in an eval cannot change anything, whatever the model asks for.
  scope: "sales:read",
  code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
}).toString();

const code = await new Promise((resolve, reject) => {
  const server = createServer((request, response) => {
    const back = new URL(request.url, REDIRECT);
    if (back.pathname !== "/callback") return response.writeHead(404).end();
    // Only an answer to THIS sign-in counts.
    const ok = back.searchParams.get("state") === state && back.searchParams.has("code");
    response.writeHead(200, { "content-type": "text/plain" }).end(ok ? "Signed in. You can close this tab." : "The sign-in did not work. Look in the terminal.");
    server.close();
    if (ok) resolve(back.searchParams.get("code"));
    else reject(new Error(`Sign-in failed: ${back.searchParams.get("error") ?? "wrong state"}`));
  });
  server.on("error", reject);
  server.listen(8976, "127.0.0.1", () => {
    console.log(`Sign in as the TEST user of company ${user.toUpperCase()}. If no browser opens, open this address:\n\n${url}\n`);
    const [command, ...options] = process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler"] : process.platform === "darwin" ? ["open"] : ["xdg-open"];
    spawn(command, [...options, url.toString()], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  });
});

const answer = await fetch(`${base}/api/auth/oauth2/token`, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: CLIENT_ID, code_verifier: verifier, resource }),
});
const body = await answer.json().catch(() => ({}));
if (!answer.ok || !body.access_token) throw new Error(`No token: ${answer.status} ${body.error ?? ""} ${body.error_description ?? ""}`);
const tokens = { ...readTokens(), [user]: { server: resource, token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 } };
fs.writeFileSync(TOKENS_FILE, JSON.stringify(tokens), { mode: 0o600 });
console.log(`Signed in. The token is in ${TOKENS_FILE} until ${new Date(tokens[user].expiresAt).toLocaleTimeString()}.`);
