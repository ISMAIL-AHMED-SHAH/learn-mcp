// The company tools. No tool takes a company or user id: the company is the one in the token.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createAuth } from "./auth";
import { isAdmin, listCompanies } from "./identity";
import { INVITE_ROLES, inviteMember, removeMember, type AuthAdapter } from "./members";
import { limited } from "./rate-limit";
import { forbidden, recoverable } from "./results";
import { readSettings, saveSettings, settingsPatch, settingsShape } from "./settings";
import type { TenantContext } from "./tenant";

const settingsText = (s: z.infer<typeof settingsShape>) =>
  `currency ${s.currency}, fiscal year starts in month ${s.fiscal_year_start_month}, large-sale threshold ${s.sales_threshold}`;

// Better Auth's own adapter, so the organization tables are written the way the plugin would.
async function authAdapter(env: Env): Promise<AuthAdapter> {
  const context = await createAuth(env, env.AUTH_DB).$context;
  // The adapter's methods are generic; this file needs only the few in AuthAdapter.
  return context.adapter as unknown as AuthAdapter;
}

export function registerCompanyTools(server: McpServer, tenant: TenantContext, env: Env): void {
  server.registerTool(
    "list_my_companies",
    {
      description:
        "List the companies the signed-in user belongs to, with their role in each, and which one this connection is for. No tool switches company: to work in another company, disconnect and connect again, then choose it.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        companies: z.array(z.object({ name: z.string(), role: z.string(), this_connection: z.boolean() })),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const all = await listCompanies(env.AUTH_DB, tenant.userId);
      const companies = all.map((c) => ({ name: c.name, role: c.role, this_connection: c.id === tenant.orgId }));
      const lines = companies.map((c) => `- ${c.name} (${c.role})${c.this_connection ? " <- this connection" : ""}`);
      const hint =
        companies.length > 1
          ? "\nTo work in another company, disconnect this connector and connect again, then choose that company."
          : "";
      return {
        content: [{ type: "text" as const, text: `${companies.length} company(ies).\n${lines.join("\n")}${hint}` }],
        structuredContent: { companies },
      };
    },
  );

  server.registerTool(
    "get_company_settings",
    {
      description:
        "Show your company's settings: currency, the month the fiscal year starts, and the amount above which a sale counts as large. Any member may read them.",
      inputSchema: z.object({}),
      outputSchema: settingsShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const { settings } = await readSettings(tenant, env.SETTINGS_CACHE);
      return { content: [{ type: "text" as const, text: settingsText(settings) }], structuredContent: settings };
    },
  );

  server.registerTool(
    "update_company_settings",
    {
      description:
        "Change your company's settings (currency as a 3-letter code, fiscal year start month 1 to 12, large-sale threshold). Give only what changes. Only company admins may use this.",
      inputSchema: settingsPatch,
      outputSchema: settingsShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    limited(tenant, async (patch) => {
      if (!isAdmin(tenant.role)) return forbidden("only company admins can change settings.");
      const settings = await saveSettings(tenant, env.SETTINGS_CACHE, patch);
      return { content: [{ type: "text" as const, text: `Saved: ${settingsText(settings)}` }], structuredContent: settings };
    }),
  );

  server.registerTool(
    "invite_member",
    {
      description:
        "Invite a person to your company by email, as a member or an admin. The server sends no email: it returns a link for you to give them. They open it, sign in with that same email address, and accept. Only company admins may use this.",
      inputSchema: z.strictObject({
        email: z.email().max(200).describe("The person's email address"),
        role: z.enum(INVITE_ROLES).default("member").describe("member (default) or admin"),
      }),
      outputSchema: z.object({
        email: z.string(),
        role: z.string(),
        expires_at: z.string(),
        accept_link: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(tenant, async (input) => {
      try {
        const made = await inviteMember(await authAdapter(env), tenant, input);
        const accept_link = `${env.BETTER_AUTH_URL}/accept-invitation?id=${encodeURIComponent(made.invitationId)}`;
        const text = `Invitation for ${made.email} as ${made.role}, valid until ${made.expiresAt}.\nGive them this link (it works only for that email address): ${accept_link}`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { email: made.email, role: made.role, expires_at: made.expiresAt, accept_link },
        };
      } catch (error) {
        return recoverable(error);
      }
    }),
  );

  server.registerTool(
    "remove_member",
    {
      description:
        "Remove a person from your company, by their email. They lose access on their next call. You cannot remove yourself or the last admin. Only company admins may use this. This cannot be undone, but they can be invited again: confirm with the user first.",
      inputSchema: z.strictObject({ email: z.email().max(200).describe("Email of the member to remove") }),
      outputSchema: z.object({ removed: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    limited(tenant, async ({ email }) => {
      try {
        await removeMember(await authAdapter(env), tenant, { email });
        return {
          content: [{ type: "text" as const, text: `${email} was removed. They lose access on their next call.` }],
          structuredContent: { removed: email },
        };
      } catch (error) {
        return recoverable(error);
      }
    }),
  );
}
