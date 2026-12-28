// The tenant router: the ONE place that turns a company into a database.
// Shared-tier companies use the shared tables (row-level security). An enterprise company
// has a row in public.tenants that points at its own database (its own Hyperdrive config).
// Tools never see any of this: they only get ctx.inCompany from the tenant module.
import { forTenant, type DbEnv, type Query } from "./db";
import { isPlanName, type PlanName } from "./plans";
import { SHARED_BINDING, TENANT_BINDINGS, type TenantBinding, type Tier } from "./tenant-databases";

export type Route = { tier: Tier; binding: TenantBinding; plan: PlanName };

// The routing table lives in the SHARED database, so the lookup always goes there. A company
// can read only its own row (row-level security), and the connector role cannot write it:
// a company must not be able to choose its own database. Only the owner scripts set a tier.
//
// The company's plan comes with the same query, so checking it on every call costs no extra trip to Neon.
// A cancelled plan ends a day after its last day even if Stripe's message about it never arrives.
const ROUTE_SQL = `select t.tier, t.db_binding,
       case when p.ends_at < now() - interval '1 day' then 'free' else coalesce(p.plan, 'free') end as plan
from (select $1::text as org_id) c
left join public.tenants t on t.org_id = c.org_id
left join public.company_plans p on p.org_id = c.org_id`;

export async function resolveRoute(env: DbEnv, orgId: string): Promise<Route> {
  const [row] = await sharedRunner(env, orgId)((query) => query(ROUTE_SQL, [orgId]));
  const { tier, db_binding, plan } = row;
  if (!isPlanName(plan)) throw new Error("This company's plan is not valid");
  if (tier === null) return { tier: "shared", binding: SHARED_BINDING, plan }; // no row = a normal, shared-tier company
  const known = TENANT_BINDINGS.find((b) => b === db_binding);
  if ((tier !== "shared" && tier !== "enterprise") || !known) {
    // Fail closed: never guess a database for a company.
    throw new Error("This company's database route is not valid");
  }
  return { tier, binding: known, plan };
}

// The scoped transaction a tool gets. The route is fixed here, from the router's answer.
export function runnerFor(env: DbEnv, orgId: string, route: Pick<Route, "binding">) {
  return <T>(fn: (query: Query) => Promise<T>): Promise<T> =>
    forTenant({ env, orgId, binding: route.binding }, fn);
}

// Plans and payment (migration 0017) live in the SHARED database for every company, also for one with a database of
// its own: like the routing table, they are needed before the company's own database is known.
export const sharedRunner = (env: DbEnv, orgId: string) => runnerFor(env, orgId, { binding: SHARED_BINDING });

// For a message from Stripe, which has no signed-in user. No company is set here, so row-level security hides
// everything except the one row with exactly this ID. null: not an ID that this server wrote down.
export async function companyOfStripeId(env: DbEnv, stripeId: string): Promise<string | null> {
  const [row] = await sharedRunner(env, "")((query) => query("select public.company_of_stripe_id($1) as org_id", [stripeId]));
  return typeof row?.org_id === "string" ? row.org_id : null;
}
