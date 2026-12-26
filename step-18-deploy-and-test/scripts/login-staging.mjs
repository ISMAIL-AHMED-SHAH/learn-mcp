// Signs the two test users in on STAGING without a browser, for the pipeline. It walks the same way as the sign-in
// pages: password, company, consent, token. The app may only read (scope sales:read).
//   node scripts/login-staging.mjs            both users
//   node scripts/login-staging.mjs --local    on the local server
// The passwords come from the environment: TEST_USER_A_EMAIL, TEST_USER_A_PASSWORD, and the same with B. They are test
// accounts that exist on staging only. There is no way to point this at production.
import { createHash, randomBytes } from "node:crypto";
import { namesOf } from "../src/environments.ts";
import { saveToken } from "./mcp.mjs";

const base = namesOf(process.argv.includes("--local") ? "development" : "staging").url;
const CLIENT_ID = "learn-mcp-step-18-checks"; // verification/checks-client/
const REDIRECT = "http://127.0.0.1:8976/callback";
const SCOPE = "sales:read";

async function signIn(user) {
  const [email, password] = ["EMAIL", "PASSWORD"].map((what) => process.env[`TEST_USER_${user.toUpperCase()}_${what}`]);
  if (!email || !password) throw new Error("the email or the password is not set");
  const cookies = new Map();
  const send = async (path, init = {}) => {
    const answer = await fetch(new URL(path, base), {
      ...init, redirect: "manual", signal: AbortSignal.timeout(30_000),
      headers: { origin: base, cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "), ...init.headers },
    });
    for (const cookie of answer.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      cookies.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
    }
    return answer;
  };
  // Never prints the body it sent, because that holds the password.
  const post = async (path, body) => {
    const answer = await send(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await answer.json().catch(() => ({}));
    if (!answer.ok) throw new Error(`${path} answered ${answer.status} ${data.message ?? data.error ?? ""}`);
    return data;
  };
  // Where the server sends the browser next. The query is signed, so it is passed on as it is.
  const next = (data) => {
    const address = data.url ?? data.redirect_uri ?? data.redirectURI;
    if (!address) throw new Error("the server did not say where to go next");
    return new URL(address, base);
  };

  const [verifier, state] = [randomBytes(32).toString("base64url"), randomBytes(32).toString("base64url")];
  const start = await send(`/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: "code", client_id: CLIENT_ID, redirect_uri: REDIRECT, state, resource: `${base}/mcp`, scope: SCOPE,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  })}`);
  // A browser gets a redirect. A program gets the same address as JSON.
  let page = start.headers.has("location") ? new URL(start.headers.get("location"), base) : next(await start.json());
  if (page.pathname !== "/login") throw new Error(`expected the sign-in page, got ${page.pathname} ${page.searchParams.get("error_description") ?? ""}`);
  page = next(await post("/api/auth/sign-in/email", { email, password, oauth_query: page.search.slice(1) }));
  for (let steps = 0; !page.searchParams.has("code"); steps++) {
    const oauth_query = page.search.slice(1);
    if (steps > 3) throw new Error("the sign-in does not end");
    if (page.pathname === "/select-company") {
      const { companies } = await (await send("/companies")).json();
      if (companies.length !== 1) throw new Error(`a test user must belong to exactly one company, not ${companies.length}`);
      await post("/companies/select", { organizationId: companies[0].id });
      page = next(await post("/api/auth/oauth2/continue", { postLogin: true, oauth_query }));
    } else if (page.pathname === "/consent") {
      page = next(await post("/api/auth/oauth2/consent", { accept: true, scope: SCOPE, oauth_query }));
    } else throw new Error(`unexpected page ${page.pathname} ${page.searchParams.get("error") ?? ""}`);
  }
  if (page.searchParams.get("state") !== state) throw new Error("this is not the answer to this sign-in");

  const answer = await send("/api/auth/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: page.searchParams.get("code"), redirect_uri: REDIRECT, client_id: CLIENT_ID, code_verifier: verifier, resource: `${base}/mcp` }),
  });
  const body = await answer.json().catch(() => ({}));
  if (!body.access_token) throw new Error(`no token: ${answer.status} ${body.error ?? ""}`);
  saveToken(user, `${base}/mcp`, body);
}

for (const user of ["a", "b"]) {
  try {
    await signIn(user);
    console.log(`ok    test user ${user} is signed in, for reading only`);
  } catch (error) {
    console.error(`FAIL  test user ${user}: ${error.message}`);
    process.exitCode = 1;
  }
}
