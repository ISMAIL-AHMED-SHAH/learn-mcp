// The two tools about the plan. Neither costs a unit, so a company that reached its limit can still see why and act.
// Neither can change a plan: upgrade_plan only leads to Stripe's page, and Stripe tells this server the rest.
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { planDetails, startPayment } from "./billing";
import { supportsLinks } from "./client";
import { askToOpen, pageAnswer } from "./confirm";
import { isAdmin } from "./identity";
import { PAID_PLANS, PLANS, ROWS_PER_UNIT, UNITS_PER_REPORT_YEAR } from "./plans";
import { limited } from "./rate-limit";
import { failure, forbidden, recoverable } from "./results";
import { SCREENS } from "./screens";
import { myPlanShape, type MyPlan } from "./shapes";
import type { StripeEnv } from "./stripe";
import type { TenantContext } from "./tenant";
import { billingPage, upgradeLinks } from "./usage";

const AFTER = "The plan changes when Stripe confirms the payment, usually within a minute. Call get_my_plan to see it, and do not say that the plan changed before that.";

function planText(p: MyPlan): string {
  return [
    `${p.plan_title} plan. ${p.units_used} of ${p.units_limit} units used this month, ${p.units_left} left. Counting starts again on ${p.resets_on} (UTC).`,
    ...(p.ends_on ? [`The plan was cancelled and ends on ${p.ends_on}. After that the company is on the Free plan.`] : []),
    ...(p.payment_problem ? ["The last payment failed. Stripe is trying again, and the plan stays until it gives up."] : []),
    `A tool call costs ${p.costs.tool_call} unit, an import 1 unit for every ${p.costs.import_rows_per_unit} rows, and a sales report ${p.costs.report_per_year} units for each year.`,
    ...p.plans.map((o) => `${o.title}: $${o.usd_per_month} a month, ${o.units} units.`),
    ...(p.manage_url ? [`An owner or admin can change the plan with upgrade_plan, or here: ${p.manage_url}`] : []),
  ].join("\n");
}

export function registerPlanTools(server: McpServer, who: TenantContext, env: StripeEnv & { BETTER_AUTH_URL: string }): void {
  registerAppTool(
    server,
    "get_my_plan",
    {
      description:
        "Show the company's plan, how many units it used this month, how many are left and when counting starts again. Use it when the user asks about their plan, usage or limit" +
        (upgradeLinks() ? ", and after an upgrade to see whether it has arrived" : "") +
        ". It also shows a small screen in apps that support screens. It costs no units and works when the limit is reached.",
      inputSchema: z.object({}),
      outputSchema: myPlanShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: SCREENS.myPlan } },
    },
    async () => {
      const [details, usage] = await Promise.all([planDetails(who), who.usage.look()]);
      // who.plan and not details.plan: it is what the limits go by at this moment (src/router.ts).
      const { title, units } = PLANS[who.plan];
      const running = details.plan === who.plan && who.plan !== "free";
      const links = upgradeLinks();
      const plan: MyPlan = {
        plan: who.plan, plan_title: title,
        units_used: usage.used, units_limit: units, units_left: Math.max(0, units - usage.used), resets_on: usage.resets_on,
        ends_on: running ? details.ends_on : null,
        payment_problem: running && details.status === "past_due",
        costs: { tool_call: 1, import_rows_per_unit: ROWS_PER_UNIT, report_per_year: UNITS_PER_REPORT_YEAR },
        plans: links ? PAID_PLANS.map((name) => ({ title: PLANS[name].title, usd_per_month: PLANS[name].usd_per_month, units: PLANS[name].units })) : [],
        manage_url: links && isAdmin(who.role) ? billingPage() : null,
      };
      return { content: [{ type: "text" as const, text: planText(plan) }], structuredContent: plan };
    },
  );

  // Off in a server for ChatGPT's directory: the tool then does not exist at all.
  if (!upgradeLinks()) return;
  server.registerTool(
    "upgrade_plan",
    {
      description:
        "Open Stripe's payment page so that the user can buy a bigger plan for their company, or change or cancel the plan it already pays for. Owners and admins only. Use it only when the user asks to upgrade, change or cancel the plan. It charges nothing and changes nothing by itself: the user pays on Stripe's page. Never ask for card details in the chat.",
      inputSchema: z.strictObject({ plan: z.enum(PAID_PLANS).describe("The plan the user wants. If the company pays already, Stripe's page lets the user choose there") }),
      outputSchema: z.object({ page: z.enum(["checkout", "portal"]).nullable(), url: z.string().nullable(), opened: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    limited(who, async ({ plan }, ctx) => {
      if (!isAdmin(who.role)) return forbidden("only an owner or admin of the company can change its plan.");
      try {
        const answered = supportsLinks(ctx) ? pageAnswer(ctx, "upgrade_plan") : null;
        if (answered === "declined") return failure("The user did not open the payment page. Nothing was charged and the plan did not change. Do not ask again unless they want it.", "not_confirmed");
        if (answered === "opened") {
          return { content: [{ type: "text" as const, text: `The user agreed to open Stripe's page. ${AFTER}` }], structuredContent: { page: null, url: null, opened: true } };
        }
        const { kind, url } = await startPayment(env, who, plan);
        const { title, usd_per_month } = PLANS[plan];
        const what = kind === "checkout"
          ? `Pay for the ${title} plan on Stripe's page: $${usd_per_month} a month for your whole company. This is Stripe's test mode, so no real money moves.`
          : "Your company already has a paid plan. Stripe's page lets you change or cancel it.";
        if (supportsLinks(ctx)) return await askToOpen(ctx, "upgrade_plan", what, url);
        return {
          content: [{ type: "text" as const, text: `${what}\nGive the user this link to open in their browser: ${url}\n${AFTER}` }],
          structuredContent: { page: kind, url, opened: false },
        };
      } catch (error) {
        return recoverable(error);
      }
    }),
  );
}
