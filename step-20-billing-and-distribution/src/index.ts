import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { createAuth } from "./auth";
import { serveBilling } from "./billing-page";
import { verifyState } from "./confirm";
import { registerCompanyTools } from "./company-tools";
import { registerDashboard } from "./dashboard-tool";
import { registerDraftTools } from "./draft-tools";
import { consumeQueue } from "./import-consumer";
import { consumeEvents, sweepOutboxes } from "./event-delivery";
import { queueKind } from "./environments";
import { registerEventTools } from "./event-tools";
import { registerEvents } from "./events-extension";
import { registerImportTools } from "./import-tools";
import { addGate } from "./gate";
import { version } from "../package.json";
import { ToolError, paramsFor, type Row } from "./db";
import type { EmbedEnv } from "./embed";
import { isAdmin, listCompanies, listMembers, lookupRole } from "./identity";
import { acceptInvitation, type AuthAdapter } from "./members";
import { acceptInvitationPage, consentPage, homePage, loginPage, selectCompanyPage } from "./pages";
import { registerPlanTools } from "./plan-tools";
import { registerPlaybookTools } from "./playbook-tools";
import { QUESTION_NAMES, QUESTIONS } from "./questions";
import { forbidden } from "./results";
import { registerReportTools } from "./report-tools";
import { registerScreens } from "./screens";
import { registerSearchTools } from "./search-tools";
import { registerSalesTools } from "./sales-tools";
import { registerSkills } from "./skills";
import { receivePayment } from "./stripe-webhook";
import { registerTasks } from "./tasks";
import { asData } from "./text";
import { ALL_SCOPES } from "./tool-rules";
import { resolveTenant, tenantFrom, type TenantContext, type TenantInfo } from "./tenant";

const MAX_ROWS = 100;
const rowsShape = z.array(z.record(z.string(), z.unknown()));

function textTable(rows: Row[]): string {
  if (rows.length === 0) return "(no rows)";
  const cols = Object.keys(rows[0]);
  const line = (r: Row) => cols.map((c) => String(r[c] ?? "")).join(" | ");
  return [cols.join(" | "), ...rows.map(line)].join("\n");
}

const NO_DATA_HINT =
  "Your company has no sales data yet. An admin can load the sample data (npm run seed -- <companyId>).";

// The tenant was put there by withIdentity() after the token was verified and the company
// was resolved. It is plain data: the handler's database access is built from it per request.
function tenantOf(authInfo: { extra?: Record<string, unknown> } | undefined): TenantContext {
  const e = authInfo?.extra;
  const text = (k: string) => (typeof e?.[k] === "string" ? (e[k] as string) : "");
  if (!e || !text("userId") || !text("orgId") || !text("role") || !text("tier") || !text("binding") || !text("requestId")) {
    throw new Error("Missing verified identity");
  }
  return tenantFrom(e as unknown as TenantInfo, env);
}

// Called on EVERY request: nothing about a request is kept between calls.
function createServer(who: TenantContext): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-20", version }, { requestState: { verify: verifyState } });
  // Before any tool is registered: from here on, each one goes through src/gate.ts.
  addGate(server, who);
  // Every business query goes through this: one transaction, scoped to the token's company,
  // in the database the router chose for that company. A tool never learns which one.
  const inCompany = who.inCompany;

  server.registerTool(
    "answer_business_question",
    {
      description:
        "Answer one named business question over ALL your company's orders, without a chart. Use it for what get_sales_summary cannot do: the AVERAGE, smallest and largest order value over all time, repeat customers, the slowest products, and prices that changed. Choose the question by name: " +
        QUESTION_NAMES.map((n) => `${n} (${QUESTIONS[n].title})`).join("; ") +
        ". 'limit' (1 to 20, default 5) caps the rows for the questions marked 'uses the limit'. You cannot send SQL: pick a name.",
      inputSchema: z.object({
        question: z.enum(QUESTION_NAMES).describe("The name of the business question"),
        limit: z.number().int().min(1).max(20).default(5).describe("How many rows, for ranked questions"),
      }),
      outputSchema: z.object({ question: z.string(), title: z.string(), rows: rowsShape }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ question, limit }) => {
      const q = QUESTIONS[question];
      const all = await inCompany((query) => query(q.sql, paramsFor(q.sql, who.orgId, limit)));
      const rows = all.slice(0, MAX_ROWS);
      const text = rows.length === 0 ? `${q.title}\n${NO_DATA_HINT}` : `${q.title}\n${asData(textTable(rows))}`;
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: { question, title: q.title, rows },
      };
    },
  );

  // Step 9: orders, sales totals and the order form, with their screens.
  registerSalesTools(server, who, env.SETTINGS_CACHE, env.EVENTS);

  // Admin only. The role was read from the database for THIS request, and the check is
  // here in the handler, because hiding a tool from a list does not stop a direct call.
  server.registerTool(
    "list_company_members",
    {
      description:
        "List the people in the signed-in user's company with their roles. Only company admins may use this.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        count: z.number(),
        members: z.array(
          z.object({ userId: z.string(), name: z.string(), email: z.string(), role: z.string() }),
        ),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      if (!isAdmin(who.role)) return forbidden("only company admins can list members.");
      const members = await listMembers(env.AUTH_DB, who.orgId);
      const lines = members.map((m) => `- ${m.name} <${m.email}>: ${m.role}`);
      return {
        content: [
          { type: "text" as const, text: `${members.length} member(s).\n${asData(lines.join("\n"))}` },
        ],
        structuredContent: { count: members.length, members },
      };
    },
  );

  registerScreens(server);
  // Step 7: settings, the company list, invitations and removal.
  registerCompanyTools(server, who, env);
  // Step 8: search by meaning.
  registerSearchTools(server, who, env as unknown as EmbedEnv);
  // Step 10: the company playbook, and the skills built around the tools.
  registerPlaybookTools(server, who);
  registerSkills(server, who);
  // Step 11: a draft order built over several calls. Every tool that writes, old or new, also
  // checks the user's rate limit first (src/rate-limit.ts).
  registerDraftTools(server, who, env.SETTINGS_CACHE, env.EVENTS);
  // Step 12: a big import, done in the background by queue() below.
  registerImportTools(server, who, env.ORDER_IMPORTS);
  // Step 13: a sales report, built step by step by the Workflow below, that waits for an admin.
  // Step 14: the same report as an MCP task, which the app follows by itself.
  const jobs = { who, workflow: env.SALES_REPORTS, settingsCache: env.SETTINGS_CACHE };
  registerReportTools(server, jobs);
  registerTasks(server, jobs);
  // Step 19: one screen for a whole question, put together from approved blocks.
  registerDashboard(server, jobs);
  // Step 15: events that apps can subscribe to, and a plain tool for apps that cannot.
  registerEvents(server, who, env.EVENTS);
  registerEventTools(server, who);
  // Step 20: the plan, and the way to Stripe's payment page.
  registerPlanTools(server, who, env);

  return server;
}
// The runtime finds the Durable Object and Workflow classes among the Worker's exports.
export { CompanyUsage } from "./company-usage";
export { UserState } from "./user-state";
export { SalesReport } from "./report-workflow";

// Created ONCE when the Worker starts, and reused for every request.
// Its factory is called per request and receives that request's verified authInfo.
const handler = createMcpHandler((ctx) => createServer(tenantOf(ctx.authInfo)));

function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

// Runs AFTER the token was verified. The tenant module works out the company (from the
// token's org_id claim), checks the user is STILL a member, reads their current role and
// asks the router which database the company lives in. Removal or demotion applies on the
// next call.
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
  // One log line per request, starting with the company: `npx cf observability tail` shows which
  // database each company's queries are sent to.
  console.log(JSON.stringify({ org: tenant.orgId, event: "tenant", tier: tenant.tier, db: tenant.binding, requestId: tenant.requestId }));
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
    requiredScopes: ["sales:read"],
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

    // Stripe has no token. Its signature is checked in src/stripe.ts, before anything else is looked at.
    if (request.method === "POST" && pathname === "/stripe/webhook") return receivePayment(request, e);
    const billing = pathname.startsWith("/billing") ? await serveBilling(request, e, pathname) : null;
    if (billing) return billing;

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

  // Called by Cloudflare Queues, not by a person: there is no token here, only the message.
  async queue(batch, e) {
    if (queueKind(batch.queue)?.startsWith("events")) await consumeEvents(batch, e);
    else await consumeQueue(batch, e);
  },

  // Called by the clock (cloudflare.config.ts): finds events whose note never reached the queue.
  async scheduled(_controller, e) {
    await sweepOutboxes(e);
  },
} satisfies ExportedHandler<Env>;