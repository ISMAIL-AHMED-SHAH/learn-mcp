// The company tools. No tool takes a company or user id: the company is the one in the token.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { recentCalls } from "./audit";
import { createAuth } from "./auth";
import { confirm, confirmationToken } from "./confirm";
import { isAdmin, listCompanies, listMembers, namesIn } from "./identity";
import { checkInvite, checkRemoval, INVITE_ROLES, inviteMember, removeMember, type AuthAdapter } from "./members";
import { limited } from "./rate-limit";
import { forbidden, recoverable } from "./results";
import { saveSettings, settingsOf, settingsPatch, settingsShape } from "./settings";
import type { TenantContext } from "./tenant";
import { asData, hasHidden, NO_HIDDEN } from "./text";

const settingsText = (s: z.infer<typeof settingsShape>) =>
  `currency ${s.currency}, an order above ${s.approval_limit} waits for a manager, time zone ${s.time_zone}`;

// Better Auth's own adapter, so the organization tables are written the way the plugin would.
async function authAdapter(env: Env): Promise<AuthAdapter> {
  const context = await createAuth(env, env.AUTH_DB).$context;
  // The adapter's methods are generic; this file needs only the few in AuthAdapter.
  return context.adapter as unknown as AuthAdapter;
}

export function registerCompanyTools(server: McpServer, tenant: TenantContext, env: Env): void {
  // Managers only. The role was read from the database for THIS request, and the check is here in the handler,
  // because hiding a tool from a list does not stop a direct call.
  server.registerTool(
    "list_company_members",
    {
      description: "List the people in the signed-in user's company with their roles. A member is staff, an admin is a manager. Only company admins may use this.",
      inputSchema: z.object({}),
      outputSchema: z.object({ count: z.number(), members: z.array(z.object({ name: z.string(), email: z.string(), role: z.string() })) }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      if (!isAdmin(tenant.role)) return forbidden("only company admins can list members.");
      const members = (await listMembers(env.AUTH_DB, tenant.orgId)).map(({ name, email, role }) => ({ name, email, role }));
      const lines = members.map((m) => `- ${m.name} <${m.email}>: ${m.role}`);
      return { content: [{ type: "text" as const, text: `${members.length} member(s).\n${asData(lines.join("\n"))}` }], structuredContent: { count: members.length, members } };
    },
  );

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
        content: [{ type: "text" as const, text: `${companies.length} company(ies).\n${asData(lines.join("\n"))}${hint}` }],
        structuredContent: { companies },
      };
    },
  );

  server.registerTool(
    "get_company_settings",
    {
      description:
        "Show your company's settings: currency, the approval limit (a purchase order above it waits for a manager) and the time zone. Any member may read them.",
      inputSchema: z.object({}),
      outputSchema: settingsShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const settings = await tenant.inCompany((query) => settingsOf(query, tenant.orgId));
      return { content: [{ type: "text" as const, text: settingsText(settings) }], structuredContent: settings };
    },
  );

  server.registerTool(
    "update_company_settings",
    {
      description:
        "Change your company's settings (currency as a 3-letter code, approval_limit, time_zone). Give only what changes. A higher approval_limit lets staff order more without a manager, so the user is asked to confirm. Changing the currency converts no amounts. Orders that already wait keep waiting. Only company admins may use this.",
      inputSchema: settingsPatch,
      outputSchema: settingsShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    limited(tenant, async (input, ctx) => {
      if (!isAdmin(tenant.role)) return forbidden("only company admins can change settings.");
      const { confirmation_token: _, ...patch } = input;
      const old = await tenant.inCompany((query) => settingsOf(query, tenant.orgId));
      const stop = await confirm(tenant, ctx, {
        tool: "update_company_settings", input, shown: old, type: "settings",
        happens: `Change your company's settings.\nNOW: ${settingsText(old)}\nNEW: ${settingsText({ ...old, ...patch })}`,
      });
      if (stop) return stop;
      const settings = await tenant.inCompany((query) => saveSettings(query, tenant.orgId, tenant.userId, patch));
      return { content: [{ type: "text" as const, text: `Saved: ${settingsText(settings)}` }], structuredContent: settings };
    }),
  );

  server.registerTool(
    "invite_member",
    {
      description:
        "Invite a person to your company by email, as a member or an admin. The server sends no email: it returns a link for you to give them. They open it, sign in with that same email address, and accept. The user is asked to confirm, because the person will see the company's data. Only company admins may use this.",
      inputSchema: z.strictObject({
        email: z.email().max(200).refine((e) => !hasHidden(e), NO_HIDDEN).describe("The person's email address"),
        role: z.enum(INVITE_ROLES).default("member").describe("member (default) or admin"),
        confirmation_token: confirmationToken,
      }),
      outputSchema: z.object({
        email: z.string(),
        role: z.string(),
        expires_at: z.string(),
        accept_link: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(tenant, async (input, ctx) => {
      try {
        const adapter = await authAdapter(env);
        const email = await checkInvite(adapter, tenant, input);
        const stop = await confirm(tenant, ctx, {
          tool: "invite_member", input, type: email,
          happens:
            `Invite ${email} to your company as ${input.role === "admin" ? "an ADMIN. They will be able to approve orders, change products, suppliers and settings, and remove people" : "a member. They will be able to read the stock, suppliers and orders, record stock changes, and order up to the limit"}.`,
        });
        if (stop) return stop;
        const made = await inviteMember(adapter, tenant, input);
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
        "Remove a person from your company, by their email. They lose access on their next call. You cannot remove yourself or the last admin. Only company admins may use this. The user is asked to confirm by typing the person's email. The person can be invited again later.",
      inputSchema: z.strictObject({
        email: z.email().max(200).describe("Email of the member to remove"),
        confirmation_token: confirmationToken,
      }),
      outputSchema: z.object({ removed: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    limited(tenant, async (input, ctx) => {
      try {
        const adapter = await authAdapter(env);
        const { email, role } = await checkRemoval(adapter, tenant, input);
        const stop = await confirm(tenant, ctx, {
          tool: "remove_member", input, shown: role, type: email,
          happens: `Remove ${email} (${role}) from your company. They lose access at once.`,
        });
        if (stop) return stop;
        await removeMember(adapter, tenant, { email });
        return {
          content: [{ type: "text" as const, text: `${email} was removed. They lose access on their next call.` }],
          structuredContent: { removed: email },
        };
      } catch (error) {
        return recoverable(error);
      }
    }),
  );

  server.registerTool(
    "list_audit_log",
    {
      description:
        "Show who used this server lately: person, tool, time and how the call ended, newest first. Use it when an admin asks who did something, or whether calls were refused. It never contains what was sent or returned. Outcomes: ok, error, forbidden (no right), asked (waiting for a confirmation), not_confirmed (a confirmation was refused). Only company admins may use this.",
      inputSchema: z.strictObject({
        outcome: z.enum(["ok", "error", "forbidden", "asked", "not_confirmed"]).optional().describe("Only calls that ended this way"),
        limit: z.number().int().min(1).max(100).default(20),
      }),
      outputSchema: z.object({
        calls: z.array(z.object({ at: z.string(), user: z.string(), action: z.string(), outcome: z.string(), duration_ms: z.number() })),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ outcome, limit }) => {
      if (!isAdmin(tenant.role)) return forbidden("only company admins can read the audit log.");
      const rows = await recentCalls(tenant, outcome, limit);
      // The log holds only IDs. The names come from the company's members of today.
      const nameOf = await namesIn(env.AUTH_DB, tenant.orgId);
      const calls = rows.map((r) => ({
        at: r.at, user: nameOf(r.user_id) ?? "", action: r.action, outcome: r.outcome, duration_ms: r.duration_ms,
      }));
      const text = calls.length === 0 ? "No calls yet." : asData(calls.map((c) => `${c.at} ${c.user}: ${c.action}, ${c.outcome}`).join("\n"));
      return { content: [{ type: "text" as const, text }], structuredContent: { calls } };
    },
  );
}
