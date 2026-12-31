// The tenant module. Everything a request needs to know about WHO and WHICH COMPANY is
// worked out here, once, from the verified token, and then handed to every handler.
//   - The company (orgId) and user come ONLY from the verified token.
//   - Membership and the CURRENT role come from the database on every request, so a removed
//     member or a demoted admin loses access on the very next call.
//
// All companies share one database, with row-level security. A company with a database of its own would need a
// router here (step 7 has one). No customer asked for it, so it is left out: see plan.md, section 4.
import { forTenant, type DbEnv, type Query } from "./db";
import { lookupRole } from "./identity";
import type { UserState } from "./user-state";

// The plain data about a request's company. It is safe to pass around and to log.
export type TenantInfo = { orgId: string; userId: string; role: string; requestId: string };

// What a handler receives: the data above, plus the one way to reach the company's rows.
export type TenantContext = TenantInfo & {
  inCompany<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  // This user's own Durable Object in this company: draft order and call limit.
  state: DurableObjectStub<UserState>;
};

export type TenantResult = { ok: true; tenant: TenantInfo } | { ok: false; status: 403; message: string };

export async function resolveTenant(claims: Record<string, unknown>, env: { AUTH_DB: D1Database }): Promise<TenantResult> {
  const { sub: userId, org_id: orgId } = claims;
  if (typeof userId !== "string" || typeof orgId !== "string") {
    return { ok: false, status: 403, message: "This token is not tied to a company. Connect again." };
  }
  const role = await lookupRole(env.AUTH_DB, userId, orgId);
  if (role === null) return { ok: false, status: 403, message: "You are no longer a member of this company." };
  return { ok: true, tenant: { orgId, userId, role, requestId: crypto.randomUUID() } };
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
  return { ...info, inCompany: (fn) => forTenant({ env, orgId: info.orgId }, fn), state: userStateOf(env, info) };
}

// ---- Names that carry the company -------------------------------------------------------
// Every Durable Object name starts with the company, so two companies can never share one. The parts are checked,
// so a ":" typed by a user can never build a name that looks like another company's.
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function tenantObjectName(ctx: Pick<TenantInfo, "orgId" | "userId">): string {
  if (!ID.test(ctx.orgId)) throw new Error("Not a valid company id");
  if (!ID.test(ctx.userId)) throw new Error("Not a valid user id");
  return `org:${ctx.orgId}:user:${ctx.userId}`;
}
