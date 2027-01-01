import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { version } from "../package.json";
import { createAuth } from "./auth";
import { registerCatalogTools } from "./catalog-tools";
import { registerCompanyTools } from "./company-tools";
import { verifyState } from "./confirm";
import { ToolError } from "./db";
import { registerDraftTools } from "./draft-tools";
import { addGate } from "./gate";
import { listCompanies, lookupRole } from "./identity";
import { acceptInvitation, type AuthAdapter } from "./members";
import { registerOrderTools } from "./order-tools";
import { acceptInvitationPage, consentPage, homePage, loginPage, selectCompanyPage } from "./pages";
import { registerPlaybookTools } from "./playbook-tools";
import { registerScreens } from "./screens";
import { registerSkills } from "./skills";
import { registerStockTools } from "./stock-tools";
import { resolveTenant, tenantFrom, type TenantContext, type TenantInfo } from "./tenant";
import { ALL_SCOPES } from "./tool-rules";

// The tenant was put there by withIdentity() after the token was verified and the company
// was resolved. It is plain data: the handler's database access is built from it per request.
function tenantOf(authInfo: { extra?: Record<string, unknown> } | undefined): TenantContext {
  const e = authInfo?.extra;
  const text = (k: string) => (typeof e?.[k] === "string" ? (e[k] as string) : "");
  if (!e || !text("userId") || !text("orgId") || !text("role") || !text("requestId")) {
    throw new Error("Missing verified identity");
  }
  return tenantFrom(e as unknown as TenantInfo, env);
}

// The client's people could not tell in the demo whether something was saved (CLIENT.md, section 6). Apps give this
// text to the model.
const INSTRUCTIONS =
  "After every call that changes something, tell the user in one short line what was saved and the new figure or order number, or that nothing was saved and why. " +
  "Never say that something was saved unless a tool of this server answered so. If the user asks whether it worked, look it up with list_stock_movements, show_purchase_order or view_draft, and do not repeat the change.";

// Called on EVERY request: nothing about a request is kept between calls.
function createServer(who: TenantContext): McpServer {
  const server = new McpServer({ name: "stockroom-inventory", version }, { instructions: INSTRUCTIONS, requestState: { verify: verifyState } });
  // Before any tool is registered: from here on, each one goes through src/gate.ts.
  addGate(server, who);
  registerScreens(server);
  registerStockTools(server, who, env.AUTH_DB);
  registerOrderTools(server, who, env.AUTH_DB);
  registerDraftTools(server, who);
  registerCatalogTools(server, who);
  registerCompanyTools(server, who, env);
  registerPlaybookTools(server, who);
  registerSkills(server, who);
  return server;
}
// The runtime finds the Durable Object class among the Worker's exports.
export { UserState } from "./user-state";

// Created ONCE when the Worker starts, and reused for every request.
// Its factory is called per request and receives that request's verified authInfo.
const handler = createMcpHandler((ctx) => createServer(tenantOf(ctx.authInfo)));

function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

// Runs AFTER the token was verified. The tenant module works out the company (from the
// token's org_id claim), checks the user is STILL a member and reads their current role.
// Removal or demotion applies on the next call.
export async function withIdentity(
  request: Request,
  claims: Record<string, unknown>,
  e: Env,
): Promise<Response> {
  const result = await resolveTenant(claims, e);
  if (!result.ok) {
    return jsonResponse({ error: "forbidden", error_description: result.message }, result.status);
  }
  const { tenant } = result;
  const authInfo = {
    // Left empty on purpose. The user's token was checked and its work is done: no tool can see it, so
    // none can log it or pass it on to another service.
    token: "",
    resource: new URL(`${e.BETTER_AUTH_URL}/mcp`), // where a 403 tells the app to look for the scopes
    clientId:
      typeof claims.azp === "string" ? claims.azp : typeof claims.client_id === "string" ? claims.client_id : "",
    scopes: typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [],
    expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
    extra: { ...tenant },
  };
  return handler.fetch(request, { authInfo });
}

const EXTRA_ORIGINS = ["localhost", "127.0.0.1", "claude.ai", "claude.com", "chatgpt.com"];

// Browsers add an Origin header. Servers like Claude's and ChatGPT's usually send none.
export function originAllowed(request: Request, baseUrl: string): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === new URL(baseUrl).hostname.toLowerCase() || EXTRA_ORIGINS.includes(host);
}

async function serveMcp(request: Request, e: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method === "OPTIONS") return handler(request, e, ctx);
  if (!originAllowed(request, e.BETTER_AUTH_URL)) return jsonResponse({ error: "forbidden_origin" }, 403);
  const auth = createAuth(e, e.AUTH_DB);
  const guarded = requireMcpAuth(auth, (req, claims) => withIdentity(req, claims, e), {
    // Checked before anything else: the signature, the issuer (this server), the audience (exactly this
    // address) and the expiry. A token for another server is refused with a 401.
    resource: `${e.BETTER_AUTH_URL}/mcp`,
    // The least that every call needs. The scope of each tool is checked in src/gate.ts.
    requiredScopes: ["stock:read"],
    challengeScopes: ALL_SCOPES,
  });
  const res = await guarded(request);
  if (res.status === 401 || res.status === 403) {
    const out = new Response(res.body, res);
    out.headers.set("access-control-allow-origin", "*");
    out.headers.set("access-control-expose-headers", "WWW-Authenticate");
    return out;
  }
  return res;
}

function withDiscoveryCors(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set("access-control-allow-origin", "*");
  return out;
}

async function listMyCompanies(request: Request, e: Env): Promise<Response> {
  const session = await createAuth(e, e.AUTH_DB).api.getSession({ headers: request.headers });
  if (!session) return jsonResponse({ message: "Not signed in" }, 401);
  return jsonResponse({ companies: await listCompanies(e.AUTH_DB, session.user.id) });
}

async function selectCompany(request: Request, e: Env): Promise<Response> {
  if (request.headers.get("origin") !== new URL(e.BETTER_AUTH_URL).origin) {
    return jsonResponse({ message: "Wrong origin" }, 403);
  }
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    return jsonResponse({ message: "Expected JSON" }, 415);
  }
  const auth = createAuth(e, e.AUTH_DB);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return jsonResponse({ message: "Not signed in" }, 401);
  const body = (await request.json().catch(() => null)) as { organizationId?: unknown } | null;
  const orgId = body?.organizationId;
  if (typeof orgId !== "string") return jsonResponse({ message: "organizationId is required" }, 400);
  if ((await lookupRole(e.AUTH_DB, session.user.id, orgId)) === null) {
    return jsonResponse({ message: "You are not a member of that company" }, 403);
  }
  await auth.api.setActiveOrganization({
    headers: request.headers,
    body: { organizationId: orgId },
  });
  return jsonResponse({ ok: true });
}

// The invitee accepts on a signed-in page of this server. Who they are comes from their
// session; the company and role come from the invitation, never from the request.
async function acceptInvite(request: Request, e: Env): Promise<Response> {
  if (request.headers.get("origin") !== new URL(e.BETTER_AUTH_URL).origin) {
    return jsonResponse({ message: "Wrong origin" }, 403);
  }
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    return jsonResponse({ message: "Expected JSON" }, 415);
  }
  const auth = createAuth(e, e.AUTH_DB);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return jsonResponse({ message: "Not signed in" }, 401);
  const body = (await request.json().catch(() => null)) as { invitationId?: unknown } | null;
  const id = body?.invitationId;
  if (typeof id !== "string" || id.length === 0 || id.length > 100) {
    return jsonResponse({ message: "invitationId is required" }, 400);
  }
  try {
    const adapter = (await auth.$context).adapter as unknown as AuthAdapter;
    await acceptInvitation(adapter, { id: session.user.id, email: session.user.email }, id);
    return jsonResponse({ ok: true });
  } catch (error) {
    if (error instanceof ToolError) return jsonResponse({ message: error.message }, 400);
    throw error;
  }
}

export default {
  async fetch(request, e, ctx) {
    const { pathname } = new URL(request.url);

    if (pathname === "/mcp") return serveMcp(request, e, ctx);

    if (pathname.startsWith("/.well-known/")) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS" },
        });
      }
      return withDiscoveryCors(await createAuth(e, e.AUTH_DB).handler(request));
    }

    if (pathname.startsWith("/api/auth/")) return createAuth(e, e.AUTH_DB).handler(request);

    if (request.method === "GET") {
      if (pathname === "/") return homePage();
      // Which release answers here? scripts/smoke.mjs asks after every deploy. It holds nothing about a customer.
      if (pathname === "/version") return jsonResponse({ version, environment: e.ENVIRONMENT, id: e.VERSION?.id ?? "local", tag: e.VERSION?.tag ?? "" });
      if (pathname === "/login") return loginPage();
      if (pathname === "/select-company") return selectCompanyPage();
      if (pathname === "/consent") return consentPage();
      if (pathname === "/accept-invitation") return acceptInvitationPage();
      if (pathname === "/companies") return listMyCompanies(request, e);
    }
    if (request.method === "POST" && pathname === "/companies/select") return selectCompany(request, e);
    if (request.method === "POST" && pathname === "/invitations/accept") return acceptInvite(request, e);

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;