// The tenant router: the ONE place that turns a company into a database.
// Shared-tier companies use the shared tables (row-level security). An enterprise company
// has a row in public.tenants that points at its own database (its own Hyperdrive config).
// Tools never see any of this: they only get ctx.inCompany from the tenant module.
import { forTenant, type DbEnv, type Query } from "./db";
import { SHARED_BINDING, TENANT_BINDINGS, type TenantBinding, type Tier } from "./tenant-databases";

export type Route = { tier: Tier; binding: TenantBinding };
export const SHARED_ROUTE: Route = { tier: "shared", binding: SHARED_BINDING };

// The routing table lives in the SHARED database, so the lookup always goes there. A company
// can read only its own row (row-level security), and the connector role cannot write it:
// a company must not be able to choose its own database. Only the owner scripts set a tier.
export async function resolveRoute(env: DbEnv, orgId: string): Promise<Route> {
  // A pure read, so it is safe to run again if the connection drops half way.
  const rows = await forTenant(
    { env, orgId, binding: SHARED_BINDING },
    (query) => query("select tier, db_binding from public.tenants where org_id = $1", [orgId]),
    { idempotent: true },
  );
  if (rows.length === 0) return SHARED_ROUTE; // no row = a normal, shared-tier company
  const { tier, db_binding } = rows[0];
  const known = TENANT_BINDINGS.find((b) => b === db_binding);
  if ((tier !== "shared" && tier !== "enterprise") || !known) {
    // Fail closed: never guess a database for a company.
    throw new Error("This company's database route is not valid");
  }
  return { tier, binding: known };
}

// The scoped transaction a tool gets. The route is fixed here, from the router's answer.
export function runnerFor(env: DbEnv, orgId: string, route: Route) {
  return <T>(fn: (query: Query) => Promise<T>): Promise<T> => forTenant({ env, orgId, binding: route.binding }, fn);
}
