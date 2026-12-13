import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { createAuth } from "./auth";
import { paramsFor, sqlFor, type Row } from "./db";
import { isAdmin, listCompanies, listMembers, lookupRole, type Identity } from "./identity";
import { consentPage, homePage, loginPage, selectCompanyPage } from "./pages";
import { COMPARISON_NAMES, COMPARISONS, QUESTION_NAMES, QUESTIONS } from "./questions";

const MAX_ROWS = 100;
const rowsShape = z.array(z.record(z.string(), z.unknown()));

// A recoverable error: it tells the model what to do next instead of failing.
function forbidden(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: `403 Forbidden: ${message}` }],
  };
}

function textTable(rows: Row[]): string {
  if (rows.length === 0) return "(no rows)";
  const cols = Object.keys(rows[0]);
  const line = (r: Row) => cols.map((c) => String(r[c] ?? "")).join(" | ");
  return [cols.join(" | "), ...rows.map(line)].join("\n");
}

const NO_DATA_HINT =
  "Your company has no sales data yet. An admin can load the sample data (npm run seed -- <companyId>).";

// The identity was put there by withIdentity() after the token was verified.
function identityOf(authInfo: { extra?: Record<string, unknown> } | undefined): Identity {
  const e = authInfo?.extra;
  if (!e || typeof e.userId !== "string" || typeof e.orgId !== "string" || typeof e.role !== "string") {
    throw new Error("Missing verified identity");
  }
  return { userId: e.userId, orgId: e.orgId, role: e.role };
}

// Fixed SQL that describes the design. It never touches business rows except for counting
// the signed-in company's own rows.
const SCHEMA_COLUMNS_SQL = `select table_schema as "schema", table_name as "table", column_name as "column",
       data_type as "type", (is_nullable = 'YES') as nullable
from information_schema.columns
where (table_schema = 'public' and table_name <> 'schema_migrations')
   or (table_schema = 'staging' and table_name = 'flat_sales')
order by table_schema, table_name, ordinal_position`;
const SCHEMA_KEYS_SQL = `select conrelid::regclass::text as "table", pg_get_constraintdef(oid) as definition
from pg_constraint
where contype in ('p', 'f', 'u', 'c')
  and ((connamespace = 'public'::regnamespace and conrelid::regclass::text <> 'schema_migrations')
       or conrelid::regclass::text = 'staging.flat_sales')
order by 1, 2`;
const SCHEMA_COUNTS_SQL = `select 'customers' as "table", count(*)::int as rows from public.customers where org_id = $1
union all select 'categories', count(*)::int from public.categories where org_id = $1
union all select 'products', count(*)::int from public.products where org_id = $1
union all select 'orders', count(*)::int from public.orders where org_id = $1
union all select 'order_items', count(*)::int from public.order_items where org_id = $1`;

const tableShape = z.object({
  table: z.string(),
  columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
  constraints: z.array(z.string()),
  rows_for_your_company: z.number().optional(),
});

// Called on EVERY request: nothing about a request is kept between calls.
function createServer(who: Identity): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-05", version: "1.0.0" });
  const run = sqlFor(env);

  server.registerTool(
    "describe_schema",
    {
      description:
        "Describe the sales database design: every table with its columns, keys and constraints, and how many rows your company has in each normalized table. The normalized tables are customers, categories, products, orders and order_items. The shared sample spreadsheet staging.flat_sales is also listed. Use this first when the user asks how the data is organized, or before answering a question about it.",
      inputSchema: z.object({}),
      outputSchema: z.object({ tables: z.array(tableShape) }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const [columns, keys, counts] = await Promise.all([
        run(SCHEMA_COLUMNS_SQL),
        run(SCHEMA_KEYS_SQL),
        run(SCHEMA_COUNTS_SQL, [who.orgId]),
      ]);
      const qualify = (schema: unknown, table: unknown) =>
        schema === "public" ? String(table) : `${schema}.${table}`;
      const tables = new Map<string, z.infer<typeof tableShape>>();
      for (const c of columns) {
        const name = qualify(c.schema, c.table);
        if (!tables.has(name)) tables.set(name, { table: name, columns: [], constraints: [] });
        tables.get(name)!.columns.push({
          name: String(c.column),
          type: String(c.type),
          nullable: c.nullable === true,
        });
      }
      for (const k of keys) tables.get(String(k.table))?.constraints.push(String(k.definition));
      for (const n of counts) {
        const t = tables.get(String(n.table));
        if (t) t.rows_for_your_company = Number(n.rows);
      }
      const list = [...tables.values()];
      const text = list
        .map(
          (t) =>
            `${t.table}${t.rows_for_your_company === undefined ? "" : ` (${t.rows_for_your_company} rows for your company)`}\n` +
            t.columns.map((c) => `  ${c.name}: ${c.type}${c.nullable ? "" : " not null"}`).join("\n") +
            (t.constraints.length ? "\n  " + t.constraints.join("\n  ") : ""),
        )
        .join("\n\n");
      return { content: [{ type: "text" as const, text }], structuredContent: { tables: list } };
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      description:
        "Answer one named business question from your company's sales data. Choose the question by name: " +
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
      const rows = (await run(q.sql, paramsFor(q.sql, who.orgId, limit))).slice(0, MAX_ROWS);
      const text = rows.length === 0 ? `${q.title}\n${NO_DATA_HINT}` : `${q.title}\n${textTable(rows)}`;
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: { question, title: q.title, rows },
      };
    },
  );

  server.registerTool(
    "compare_designs",
    {
      description:
        "Ask the same question of the old flat spreadsheet (staging.flat_sales, a shared sample file) and of the normalized tables (your company's rows), and explain the anomalies the flat design causes. Choose the comparison by name: " +
        COMPARISON_NAMES.map((n) => `${n} (${COMPARISONS[n].title})`).join("; ") +
        ". Use it when the user asks why normalizing matters, or why the spreadsheet disagrees with itself.",
      inputSchema: z.object({
        comparison: z.enum(COMPARISON_NAMES).describe("The name of the comparison"),
      }),
      outputSchema: z.object({
        comparison: z.string(),
        title: z.string(),
        explanation: z.string(),
        flat: rowsShape,
        normalized: rowsShape,
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ comparison }) => {
      const c = COMPARISONS[comparison];
      const [flat, normalized] = await Promise.all([
        run(c.flat, paramsFor(c.flat, who.orgId, 5)),
        run(c.normalized, paramsFor(c.normalized, who.orgId, 5)),
      ]);
      const f = flat.slice(0, MAX_ROWS);
      const n = normalized.slice(0, MAX_ROWS);
      const text =
        `${c.title}\n\nFLAT SPREADSHEET:\n${textTable(f)}\n\nNORMALIZED TABLES (your company):\n` +
        `${n.length === 0 ? NO_DATA_HINT : textTable(n)}\n\nWHY: ${c.explanation}`;
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: { comparison, title: c.title, explanation: c.explanation, flat: f, normalized: n },
      };
    },
  );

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
          { type: "text" as const, text: `${members.length} member(s).\n${lines.join("\n")}` },
        ],
        structuredContent: { count: members.length, members },
      };
    },
  );

  return server;
}
// Created ONCE when the Worker starts, and reused for every request.
// Its factory is called per request and receives that request's verified authInfo.
const handler = createMcpHandler((ctx) => createServer(identityOf(ctx.authInfo)));

function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

// Runs AFTER the token was verified. The company comes from the token's org_id claim.
// The role is read from the database now, so removal or demotion applies on the next call.
export async function withIdentity(
  request: Request,
  claims: Record<string, unknown>,
  e: { AUTH_DB: D1Database },
): Promise<Response> {
  const userId = claims.sub;
  const orgId = claims.org_id;
  if (typeof userId !== "string" || typeof orgId !== "string") {
    return jsonResponse(
      { error: "forbidden", error_description: "This token is not tied to a company. Connect again." },
      403,
    );
  }
  const role = await lookupRole(e.AUTH_DB, userId, orgId);
  if (role === null) {
    return jsonResponse(
      { error: "forbidden", error_description: "You are no longer a member of this company." },
      403,
    );
  }
  const authInfo = {
    token: "",
    clientId:
      typeof claims.azp === "string" ? claims.azp : typeof claims.client_id === "string" ? claims.client_id : "",
    scopes: typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [],
    expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
    extra: { userId, orgId, role },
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
    resource: `${e.BETTER_AUTH_URL}/mcp`,
  });
  const res = await guarded(request);
  if (res.status === 401) {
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
      if (pathname === "/login") return loginPage();
      if (pathname === "/select-company") return selectCompanyPage();
      if (pathname === "/consent") return consentPage();
      if (pathname === "/companies") return listMyCompanies(request, e);
    }
    if (request.method === "POST" && pathname === "/companies/select") return selectCompany(request, e);

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;