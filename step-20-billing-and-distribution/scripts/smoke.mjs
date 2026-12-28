// Does the deployed server answer, and is it the version that was just released? It needs no account and changes nothing.
//   node scripts/smoke.mjs production [--version <version ID>]
//   node scripts/smoke.mjs development            the local server
// With --version it asks for exactly that version, even while most of the traffic still goes to the old one.
import { namesOf } from "../src/environments.ts";

const [environment, flag, wanted] = process.argv.slice(2);
const { worker, url } = namesOf(environment) ?? {};
if (!worker || (flag && (flag !== "--version" || !wanted))) throw new Error("Usage: node scripts/smoke.mjs production [--version <id>]");

const pinned = wanted ? { "Cloudflare-Workers-Version-Overrides": `${worker}="${wanted}"` } : {};
const ask = (path, init = {}) => fetch(`${url}${path}`, { ...init, redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { ...pinned, ...init.headers } });
const list = (headers = {}) => ask("/mcp", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
const must = (ok, message) => { if (!ok) throw new Error(message); };

const checks = {
  "the right environment and version answers": async () => {
    const seen = await (await ask("/version")).json();
    must(seen.environment === environment, `this is ${seen.environment}, not ${environment}`);
    must(!wanted || seen.id === wanted, `version ${seen.id} answers, not ${wanted}`);
    return `release ${seen.version}, version ${seen.id}`;
  },
  "the sign-in page opens": async () => {
    const page = await ask("/login");
    must(page.status === 200 && (page.headers.get("content-security-policy") ?? "").includes("default-src 'none'"), `status ${page.status}`);
  },
  "no token: 401, and it says where to sign in": async () => {
    const answer = await list();
    must(answer.status === 401, `status ${answer.status}`);
    const where = /resource_metadata="([^"]+)"/.exec(answer.headers.get("www-authenticate") ?? "")?.[1];
    must(where?.startsWith(`${url}/`), `it points to ${where}`);
    const metadata = await (await ask(where.slice(url.length))).json();
    must(metadata.resource === `${url}/mcp`, `tokens would be made for ${metadata.resource}`);
  },
  "a payment message without Stripe's signature: 400": async () => {
    const { status } = await ask("/stripe/webhook", { method: "POST", body: "{}" });
    must(status === 400, `status ${status}`);
  },
  "a made-up token: 401": async () => {
    const { status } = await list({ authorization: "Bearer not.a.token" });
    must(status === 401, `status ${status}`);
  },
};

// A new version needs some seconds to reach every Cloudflare location, so each check gets a few tries.
let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  for (let attempt = 1; ; attempt++) {
    try {
      const detail = await check();
      console.log(`ok    ${name}${detail ? ` (${detail})` : ""}`);
      break;
    } catch (error) {
      if (attempt < 6 && environment !== "development") {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        continue;
      }
      failed++;
      console.error(`FAIL  ${name}: ${error.message}`);
      break;
    }
  }
}
if (failed) process.exitCode = 1;
