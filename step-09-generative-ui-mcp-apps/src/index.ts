import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { createAuth } from "./auth";
import { registerCompanyTools } from "./company-tools";
import { ToolError, paramsFor, type Row } from "./db";
import type { EmbedEnv } from "./embed";
import { isAdmin, listCompanies, listMembers, lookupRole } from "./identity";
import { acceptInvitation, type AuthAdapter } from "./members";
import { acceptInvitationPage, consentPage, homePage, loginPage, selectCompanyPage } from "./pages";
import { COMPARISON_NAMES, COMPARISONS, QUESTION_NAMES, QUESTIONS } from "./questions";
import { forbidden, recoverable } from "./results";
import { registerSearchTools } from "./search-tools";
import { createOrder, listOrders, salesSummary, SUMMARY_GROUPS, type Order } from "./sales";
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

const dateInput = z.iso.date().describe("A date as YYYY-MM-DD");

const orderShape = z.object({
  order_id: z.number(),
  order_date: z.string(),
  customer_id: z.number(),
  customer: z.string(),
  customer_email: z.string(),
  total: z.number(),
  items: z.array(
    z.object({ product_id: z.number(), product: z.string(), quantity: z.number(), unit_price: z.number() }),
  ),
});

function orderText(o: Order): string {
  const items = o.items.map((i) => `${i.quantity} x ${i.product} @ ${i.unit_price}`).join(", ");
  return `#${o.order_id} ${o.order_date} ${o.customer} <${o.customer_email}> total ${o.total}: ${items}`;
}

const tableShape = z.object({
  table: z.string(),
  columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
  constraints: z.array(z.string()),
  rows_for_your_company: z.number().optional(),
});

// Called on EVERY request: nothing about a request is kept between calls.
function createServer(who: TenantContext): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-09", version: "1.0.0" });
  // Every business query goes through this: one transaction, scoped to the token's company,
  // in the database the router chose for that company. A tool never learns which one.
  const inCompany = who.inCompany;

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
      // One connection runs one query at a time, so these are awaited in turn.
      const { columns, keys, counts } = await inCompany(async (query) => ({
        columns: await query(SCHEMA_COLUMNS_SQL),
        keys: await query(SCHEMA_KEYS_SQL),
        counts: await query(SCHEMA_COUNTS_SQL, [who.orgId]),
      }));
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
      const all = await inCompany((query) => query(q.sql, paramsFor(q.sql, who.orgId, limit)));
      const rows = all.slice(0, MAX_ROWS);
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
      const { flat, normalized } = await inCompany(async (query) => ({
        flat: await query(c.flat, paramsFor(c.flat, who.orgId, 5)),
        normalized: await query(c.normalized, paramsFor(c.normalized, who.orgId, 5)),
      }));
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

  server.registerTool(
    "list_orders",
    {
      description:
        "List your company's orders with their lines, newest first, one page at a time. Filter by date range, by customer (part of the name, or the exact email) or by product (part of the name). To get the next page, call again with the same filters and the next_cursor from the last result. For totals, use get_sales_summary instead of paging through everything.",
      inputSchema: z.object({
        from_date: dateInput.optional(),
        to_date: dateInput.optional(),
        customer: z.string().trim().min(1).max(100).optional().describe("Part of a customer name, or their email"),
        product: z.string().trim().min(1).max(100).optional().describe("Part of a product name"),
        limit: z.number().int().min(1).max(50).default(20).describe("Orders per page"),
        cursor: z.string().max(100).optional().describe("next_cursor from the previous page"),
      }),
      outputSchema: z.object({
        matching_orders: z.number(),
        orders: z.array(orderShape),
        next_cursor: z.string().nullable(),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ limit, cursor, ...filters }) => {
      try {
        const page = await inCompany((query) => listOrders(query, who.orgId, filters, limit, cursor));
        const head = `${page.matching_orders} order(s) match; ${page.orders.length} on this page.`;
        const more = page.next_cursor ? `\nMore: call again with cursor "${page.next_cursor}".` : "";
        const text = `${head}\n${page.orders.map(orderText).join("\n")}${more}`;
        return { content: [{ type: "text" as const, text }], structuredContent: page };
      } catch (error) {
        return recoverable(error);
      }
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      description:
        "Total your company's sales (orders, units, revenue), grouped by month, product or customer, optionally within a date range. Months are newest first; products and customers are highest revenue first. Use this for 'how much' and 'which is biggest' questions.",
      inputSchema: z.object({
        group_by: z.enum(SUMMARY_GROUPS).describe("What each row totals"),
        from_date: dateInput.optional(),
        to_date: dateInput.optional(),
        limit: z.number().int().min(1).max(24).default(12).describe("Most rows to return"),
      }),
      outputSchema: z.object({
        group_by: z.string(),
        totals: z.object({ orders: z.number(), units: z.number(), revenue: z.number() }),
        rows: z.array(
          z.object({ label: z.string(), orders: z.number(), units: z.number(), revenue: z.number() }),
        ),
        truncated: z.boolean(),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ group_by, limit, ...period }) => {
      const summary = await inCompany((query) => salesSummary(query, who.orgId, group_by, period, limit));
      const { totals, rows, truncated } = summary;
      const text =
        `Totals: ${totals.orders} orders, ${totals.units} units, revenue ${totals.revenue}\n` +
        (rows.length === 0 ? "(no rows)" : textTable(rows)) +
        (truncated ? "\n(more rows not shown: raise 'limit' or narrow the dates)" : "");
      return { content: [{ type: "text" as const, text }], structuredContent: { group_by, ...summary } };
    },
  );

  server.registerTool(
    "create_order",
    {
      description:
        "Record a new order for one of your company's existing customers. Give the customer's email and each product's full name with a quantity. Prices come from the catalog and cannot be set. This writes data: check the details with the user first, and do not call it again for the same order after it succeeds.",
      inputSchema: z.strictObject({
        customer_email: z.string().trim().min(3).max(200).describe("Email of an existing customer"),
        order_date: dateInput.optional().describe("YYYY-MM-DD; today if left out"),
        items: z
          .array(
            z.strictObject({
              product: z.string().trim().min(1).max(100).describe("Full product name"),
              quantity: z.number().int().min(1).max(1000),
            }),
          )
          .min(1)
          .max(20)
          .describe("One line per product"),
      }),
      outputSchema: z.object({ order: orderShape }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      try {
        const order = await inCompany((query) => createOrder(query, who.orgId, input));
        return {
          content: [{ type: "text" as const, text: `Order saved.\n${orderText(order)}` }],
          structuredContent: { order },
        };
      } catch (error) {
        return recoverable(error);
      }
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

  // Step 7: settings, the company list, invitations and removal.
  registerCompanyTools(server, who, env);
  // Step 8: search by meaning.
  registerSearchTools(server, who, env as unknown as EmbedEnv);

  return server;
}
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
    token: "",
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