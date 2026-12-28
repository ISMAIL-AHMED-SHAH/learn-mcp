// The tenant module. Everything a request needs to know about WHO and WHICH COMPANY is
// worked out here, once, from the verified token, and then handed to every handler.
//   - The company (orgId) and user come ONLY from the verified token.
//   - Membership and the CURRENT role come from the database on every request, so a removed
//     member or a demoted admin loses access on the very next call.
//   - The tier and database come from the router, never from tool input.
import { type DbEnv, type Query } from "./db";
import { lookupRole } from "./identity";
import { resolveRoute, runnerFor, type Route } from "./router";
import type { TenantBinding, Tier } from "./tenant-databases";
import { originHere, parseOrigin, type TraceOrigin } from "./trace";
import type { UserState } from "./user-state";

// The plain data about a request's company. It is safe to pass around and to log.
export type TenantInfo = {
  orgId: string;
  userId: string;
  role: string;
  tier: Tier;
  binding: TenantBinding;
  requestId: string;
};

// What a handler receives: the data above, plus the one way to reach the company's database.
export type TenantContext = TenantInfo & {
  inCompany<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  // This user's own Durable Object in this company: draft order and rate limit.
  state: DurableObjectStub<UserState>;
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
    tenant: { orgId, userId, role, tier: route.tier, binding: route.binding, requestId: crypto.randomUUID() },
  };
}

type StateEnv = { USER_STATE: DurableObjectNamespace };

// The name is built from the VERIFIED company and user. If a tool passed an id instead, the model
// (or text it read) could name someone else and open their draft. The same name always leads to
// the same object, whichever copy of the Worker answers. Getting the stub does not wake the object.
export function userStateOf(env: StateEnv, who: Pick<TenantInfo, "orgId" | "userId">): DurableObjectStub<UserState> {
  // The binding names its class as text in cloudflare.config.ts, so TypeScript is told the class here.
  return env.USER_STATE.getByName(tenantObjectName(who)) as unknown as DurableObjectStub<UserState>;
}

export function tenantFrom(info: TenantInfo, env: DbEnv & StateEnv): TenantContext {
  const run = runnerFor(env, info.orgId, { tier: info.tier, binding: info.binding });
  return { ...info, inCompany: run, state: userStateOf(env, info) };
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
// trace says which span started the work. It is for looking things up only, and decides nothing.
export type TenantEnvelope = { orgId: string; userId: string; requestId: string; trace?: TraceOrigin };

export function envelopeOf(ctx: Pick<TenantInfo, "orgId" | "userId" | "requestId">): TenantEnvelope {
  const trace = originHere();
  return { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId, ...(trace ? { trace } : {}) };
}

// A message from a queue is untrusted data: check its shape before use.
export function parseEnvelope(value: unknown): TenantEnvelope | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const ok = (x: unknown): x is string => typeof x === "string" && ORG_ID.test(x);
  if (!ok(v.orgId) || !ok(v.userId) || typeof v.requestId !== "string" || v.requestId.length > 100) return null;
  const trace = parseOrigin(v.trace);
  return { orgId: v.orgId, userId: v.userId, requestId: v.requestId, ...(trace ? { trace } : {}) };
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
  return runnerFor(env, envelope.orgId, await resolveRoute(env, envelope.orgId));
}
