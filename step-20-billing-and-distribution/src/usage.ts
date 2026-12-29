// Takes units from the company's monthly limit, and says it in words when there are not enough.
// src/gate.ts takes 1 for every tool call. An import and a report cost more, and take the rest themselves.
import { env } from "cloudflare:workers";
import { PLANS } from "./plans";
import { failure, OverPlan, type ToolFailure } from "./results";
import type { TenantContext } from "./tenant";

// Off for a server that is listed in ChatGPT's directory: OpenAI allows no plans to buy, no upgrades and no link to
// them there (DISTRIBUTION.md). The limits stay.
export const upgradeLinks = () => (env.UPGRADE_LINKS as string) === "on";
export const billingPage = () => `${env.BETTER_AUTH_URL}/billing`;

function limitText(who: TenantContext, units: number, seen: { used: number; resets_on: string }): string {
  const { title, units: limit } = PLANS[who.plan];
  const left = Math.max(0, limit - seen.used);
  return (
    `Monthly limit reached. This needs ${units} unit${units === 1 ? "" : "s"}, and your company has ${left} left: it used ${seen.used} of the ${limit} units of its ${title} plan. ` +
    `Nothing was done. Counting starts again on ${seen.resets_on} (UTC), and calling again before that will be refused too.` +
    (upgradeLinks() ? ` An owner or admin of the company can choose a bigger plan here: ${billingPage()}` : "") +
    " get_my_plan still works and shows the details."
  );
}

// For the gate. null: allowed, and counted.
export async function takeCall(who: TenantContext): Promise<ToolFailure | null> {
  // If the object cannot answer, this throws and the tool does not run: no count, no work.
  const taken = await who.usage.take(1, PLANS[who.plan].units);
  return taken.ok ? null : failure(limitText(who, 1, taken), "limited");
}

// For work with its own price. "units" is the whole price, and the 1 unit of the call is part of it.
export async function takeJob(who: TenantContext, job: string, units: number): Promise<void> {
  const taken = await who.usage.take(units, PLANS[who.plan].units, { already: 1, job });
  if (!taken.ok) throw new OverPlan(limitText(who, units, taken));
}

// Before a person is asked: nobody should say yes to something that is refused a moment later. This takes nothing.
// takeJob() still decides, because the units can be gone by the time the answer comes.
export async function checkEnough(who: TenantContext, units: number): Promise<{ used: number }> {
  const seen = await who.usage.look();
  // The call itself is counted already, and its unit is part of the price.
  if (seen.used - 1 + units > PLANS[who.plan].units) throw new OverPlan(limitText(who, units, seen));
  return seen;
}

// What a person should know before they say yes.
export async function costQuestion(who: TenantContext, units: number): Promise<string> {
  const { used } = await checkEnough(who, units);
  const { title, units: limit } = PLANS[who.plan];
  return `This uses ${units} of the ${limit} units your company has each month on the ${title} plan. ${used} are used so far.`;
}
