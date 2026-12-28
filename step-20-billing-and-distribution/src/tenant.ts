// The tenant module. Everything a request needs to know about WHO and WHICH COMPANY is
// worked out here, once, from the verified token, and then handed to every handler.
//   - The company (orgId) and user come ONLY from the verified token.
//   - Membership and the CURRENT role come from the database on every request, so a removed
//     member or a demoted admin loses access on the very next call.
//   - The tier and database come from the router, never from tool input.
import { type DbEnv, type Query } from "./db";
import { lookupRole } from "./identity";
import type { CompanyUsage } from "./company-usage";
import { isLower, isPlanName, type PlanName } from "./plans";
import { companyOfStripeId, resolveRoute, runnerFor, sharedRunner, type Route } from "./router";
import type { TenantBinding, Tier } from "./tenant-databases";
import { originHere, parseOrigin, type TraceOrigin } from "./trace";
import type { UserState } from "./user-state";

// The plain data about a request's company. It is safe to pass around and to log.
export type TenantInfo = {
  orgId: string;
  userId: string;
  role: string;
  plan: PlanName; // read from the database on every request, like the role
  tier: Tier;
  binding: TenantBinding;
  requestId: string;
};

// What a handler receives: the data above, plus the one way to reach the company's database.
export type TenantContext = TenantInfo & {
  inCompany<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  // The shared database, where the plans are. The same as inCompany, except for a company with its own database.
  inShared<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  // This user's own Durable Object in this company: draft order and rate limit.
  state: DurableObjectStub<UserState>;
  // The company's own Durable Object: the units used this month.
  usage: DurableObjectStub<CompanyUsage>;
};

export type TenantResult =
  | { ok: true; tenant: TenantInfo }
  | { ok: false; status: 403 | 503; message: string };

export async function resolveTenant(
  claims: Record<string, unknown>,
  env: DbEnv & { AUTH_DB: D1Database },
): Promise<TenantResult> {
  const userId = claims.sub;
  const orgId = claims.org_id;
  if (typeof userId !== "string" || typeof orgId !== "string") {
    return { ok: false, status: 403, message: "This token is not tied to a company. Connect again." };
  }
  const role = await lookupRole(env.AUTH_DB, userId, orgId);
  if (role === null) {
    return { ok: false, status: 403, message: "You are no longer a member of this company." };
  }
  let route: Route;
  try {
    route = await resolveRoute(env, orgId);
  } catch {
    return { ok: false, status: 503, message: "This company's data is not reachable right now. Try again." };
  }
  return {
    ok: true,
    tenant: { orgId, userId, role, plan: route.plan, tier: route.tier, binding: route.binding, requestId: crypto.randomUUID() },
  };
}

type StateEnv = { USER_STATE: DurableObjectNamespace; COMPANY_USAGE: DurableObjectNamespace };

// The name is built from the VERIFIED company and user. If a tool passed an id instead, the model
// (or text it read) could name someone else and open their draft. The same name always leads to
// the same object, whichever copy of the Worker answers. Getting the stub does not wake the object.
export function userStateOf(env: Pick<StateEnv, "USER_STATE">, who: Pick<TenantInfo, "orgId" | "userId">): DurableObjectStub<UserState> {
  // The binding names its class as text in cloudflare.config.ts, so TypeScript is told the class here.
  return env.USER_STATE.getByName(tenantObjectName(who)) as unknown as DurableObjectStub<UserState>;
}

// One object for the whole company, so its people share one count and no other company touches it.
export function companyUsageOf(env: Pick<StateEnv, "COMPANY_USAGE">, who: Pick<TenantInfo, "orgId">): DurableObjectStub<CompanyUsage> {
  return env.COMPANY_USAGE.getByName(tenantObjectName({ ...who, userId: "" }, "company")) as unknown as DurableObjectStub<CompanyUsage>;
}

export function tenantFrom(info: TenantInfo, env: DbEnv & StateEnv): TenantContext {
  const run = runnerFor(env, info.orgId, { binding: info.binding });
  return { ...info, inCompany: run, inShared: sharedRunner(env, info.orgId), state: userStateOf(env, info), usage: companyUsageOf(env, info) };
}

// ---- Names that carry the company -------------------------------------------------------
// Every key, Durable Object name, cache entry and log field starts with the company, so two
// companies can never share one. The parts are checked, so a ":" typed by a user can never
// build a key that looks like another company's.
const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_PART = /^[A-Za-z0-9_.-]{1,100}$/;

export function tenantKey(ctx: Pick<TenantInfo, "orgId">, ...parts: string[]): string {
  if (!ORG_ID.test(ctx.orgId)) throw new Error("Not a valid company id");
  if (parts.length === 0) throw new Error("A tenant key needs at least one part");
  for (const part of parts) if (!KEY_PART.test(part)) throw new Error("Not a valid key part");
  return `org:${ctx.orgId}:${parts.join(":")}`;
}

// For Durable Objects (step 11): per user, or one for the whole company.
export function tenantObjectName(
  ctx: Pick<TenantInfo, "orgId" | "userId">,
  scope: "user" | "company" = "user",
): string {
  if (!ORG_ID.test(ctx.orgId)) throw new Error("Not a valid company id");
  if (scope === "company") return `org:${ctx.orgId}`;
  if (!ORG_ID.test(ctx.userId)) throw new Error("Not a valid user id");
  return `org:${ctx.orgId}:user:${ctx.userId}`;
}

// ---- The envelope for background work ---------------------------------------------------
// Every queue message, Workflow run, task and event carries this (steps 11 to 15), and the
// handler re-checks it before touching data: rights can change after the work started.
// plan is the one the company had when the work started: the work stops if the company has a lower one by then.
// trace says which span started the work. It is for looking things up only, and decides nothing.
export type TenantEnvelope = { orgId: string; userId: string; requestId: string; plan?: PlanName; trace?: TraceOrigin };

export function envelopeOf(ctx: Pick<TenantInfo, "orgId" | "userId" | "requestId"> & { plan?: PlanName }): TenantEnvelope {
  const trace = originHere();
  return { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId, ...(ctx.plan ? { plan: ctx.plan } : {}), ...(trace ? { trace } : {}) };
}

// A message from a queue is untrusted data: check its shape before use.
export function parseEnvelope(value: unknown): TenantEnvelope | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const ok = (x: unknown): x is string => typeof x === "string" && ORG_ID.test(x);
  if (!ok(v.orgId) || !ok(v.userId) || typeof v.requestId !== "string" || v.requestId.length > 100) return null;
  const trace = parseOrigin(v.trace);
  return { orgId: v.orgId, userId: v.userId, requestId: v.requestId, ...(isPlanName(v.plan) ? { plan: v.plan } : {}), ...(trace ? { trace } : {}) };
}

export async function recheckEnvelope(
  db: D1Database,
  envelope: TenantEnvelope,
): Promise<{ ok: true; role: string } | { ok: false; reason: string }> {
  const role = await lookupRole(db, envelope.userId, envelope.orgId);
  if (role === null) return { ok: false, reason: "The user is no longer a member of this company." };
  return { ok: true, role };
}

// The one way to a company's database for work that has no request behind it. The company comes
// from the envelope, which only this server writes, and the router picks the database as usual.
export async function companyOfEnvelope(env: DbEnv, envelope: TenantEnvelope) {
  return (await workOfEnvelope(env, envelope)).inCompany;
}

// The same, for work the company pays for with its plan. The plan is read NOW: a subscription can end while an import
// waits in the queue or a report waits for its approval. planLost is then the reason to stop.
export const PLAN_LOST = "Your company's plan ended or was lowered after this work had started.";
export async function workOfEnvelope(env: DbEnv, envelope: TenantEnvelope) {
  const route = await resolveRoute(env, envelope.orgId);
  const lost = envelope.plan !== undefined && isLower(route.plan, envelope.plan);
  return { inCompany: runnerFor(env, envelope.orgId, route), planLost: lost ? PLAN_LOST : null };
}

// ---- A message from Stripe ---------------------------------------------------------------
// There is no token and no envelope. The company is the one this server wrote down beside the Stripe ID when it
// created it, never anything the message says about itself.
export async function companyOfPayment(env: DbEnv, stripeId: string) {
  const orgId = await companyOfStripeId(env, stripeId);
  return orgId === null ? null : { orgId, inShared: sharedRunner(env, orgId) };
}
// For the /billing page, after it checked that the signed-in person is an admin of this company.
export const billingOf = (env: DbEnv, orgId: string) => ({
  orgId,
  inShared: sharedRunner(env, orgId),
  planNow: async () => (await resolveRoute(env, orgId)).plan,
});
