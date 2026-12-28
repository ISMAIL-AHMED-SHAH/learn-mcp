// A company's life: invite a person, remove a member, accept an invitation.
// Better Auth's organization endpoints expect a signed-in BROWSER session, not the connector's
// OAuth token, so these functions write through Better Auth's own database adapter instead,
// inside the tenant context. Each one checks the caller's admin role itself.
import { ToolError } from "./db";
import { isAdmin } from "./identity";
import type { TenantInfo } from "./tenant";

// The few adapter calls used here. (auth.$context).adapter has all of them.
type Where = { field: string; value: string | number | boolean | Date | null };
export interface AuthAdapter {
  create(args: { model: string; data: Record<string, unknown> }): Promise<Record<string, unknown>>;
  findOne(args: { model: string; where: Where[] }): Promise<Record<string, unknown> | null>;
  findMany(args: { model: string; where?: Where[]; limit?: number }): Promise<Record<string, unknown>[]>;
  update(args: { model: string; where: Where[]; update: Record<string, unknown> }): Promise<unknown>;
  deleteMany(args: { model: string; where: Where[] }): Promise<unknown>;
}

// Not an admin: the tool turns this into a 403-style answer.
export class Forbidden extends Error {}

export const INVITE_ROLES = ["member", "admin"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

const INVITATION_HOURS = 48;
const MAX_PENDING = 50;
const NOT_VALID = "This invitation is not valid. Ask an admin of the company for a new one.";

type Caller = Pick<TenantInfo, "orgId" | "userId" | "role">;

function needAdmin(caller: Caller, what: string): void {
  if (!isAdmin(caller.role)) throw new Forbidden(`only company admins can ${what}.`);
}

const text = (v: unknown) => String(v ?? "");

// The checks that come before the question to the user, and once more before the change. Returns the address.
export async function checkInvite(adapter: AuthAdapter, caller: Caller, input: { email: string }): Promise<string> {
  needAdmin(caller, "invite people");
  const email = input.email.trim().toLowerCase();
  const person = await adapter.findOne({ model: "user", where: [{ field: "email", value: email }] });
  if (person) {
    const already = await adapter.findOne({
      model: "member",
      where: [{ field: "organizationId", value: caller.orgId }, { field: "userId", value: text(person.id) }],
    });
    if (already) throw new ToolError(`${email} is already a member of your company.`);
  }
  return email;
}

export async function inviteMember(
  adapter: AuthAdapter,
  caller: Caller,
  input: { email: string; role: InviteRole },
): Promise<{ invitationId: string; email: string; role: InviteRole; expiresAt: string }> {
  const email = await checkInvite(adapter, caller, input);
  const pending = await adapter.findMany({
    model: "invitation",
    where: [{ field: "organizationId", value: caller.orgId }, { field: "status", value: "pending" }],
    limit: MAX_PENDING + 1,
  });
  if (pending.length > MAX_PENDING) throw new ToolError("Too many pending invitations. Cancel some first.");
  // A new invitation replaces an older one for the same address.
  for (const old of pending.filter((p) => text(p.email).toLowerCase() === email)) {
    await adapter.update({ model: "invitation", where: [{ field: "id", value: text(old.id) }], update: { status: "canceled" } });
  }
  const expiresAt = new Date(Date.now() + INVITATION_HOURS * 3600_000);
  const created = await adapter.create({
    model: "invitation",
    data: {
      organizationId: caller.orgId, // from the token, never from input
      email,
      role: input.role,
      status: "pending",
      expiresAt,
      createdAt: new Date(),
      inviterId: caller.userId,
    },
  });
  return { invitationId: text(created.id), email, role: input.role, expiresAt: expiresAt.toISOString() };
}

export async function checkRemoval(adapter: AuthAdapter, caller: Caller, input: { email: string }) {
  needAdmin(caller, "remove members");
  const email = input.email.trim().toLowerCase();
  const person = await adapter.findOne({ model: "user", where: [{ field: "email", value: email }] });
  const mine = person
    ? await adapter.findOne({
        model: "member",
        where: [{ field: "organizationId", value: caller.orgId }, { field: "userId", value: text(person.id) }],
      })
    : null;
  // The same words whether the person does not exist or belongs to another company.
  if (!person || !mine) throw new ToolError(`No member with the email ${email} in your company.`);
  if (text(person.id) === caller.userId) throw new ToolError("You cannot remove yourself. Ask another admin.");
  if (isAdmin(text(mine.role))) {
    const everyone = await adapter.findMany({
      model: "member",
      where: [{ field: "organizationId", value: caller.orgId }],
      limit: 500,
    });
    if (everyone.filter((m) => isAdmin(text(m.role))).length <= 1) {
      throw new ToolError("That is the company's last admin. Make someone else an admin first.");
    }
  }
  return { userId: text(person.id), email, role: text(mine.role) };
}

export async function removeMember(adapter: AuthAdapter, caller: Caller, input: { email: string }): Promise<void> {
  const { userId } = await checkRemoval(adapter, caller, input);
  // The membership row IS the access decision: once it is gone, the next call is refused.
  await adapter.deleteMany({
    model: "member",
    where: [{ field: "organizationId", value: caller.orgId }, { field: "userId", value: userId }],
  });
  // Tidy up what this person was granted for this company (they are refused anyway).
  for (const model of ["oauthAccessToken", "oauthRefreshToken", "oauthConsent"]) {
    await adapter
      .deleteMany({ model, where: [{ field: "userId", value: userId }, { field: "referenceId", value: caller.orgId }] })
      .catch(() => {});
  }
}

// The server sends no email and does not verify addresses, so an invitation works like a
// secret link: the person needs its (unguessable) id AND must be signed in with the very
// address it was written for. The role is the one the admin chose, never one the person picks.
export async function acceptInvitation(
  adapter: AuthAdapter,
  user: { id: string; email: string },
  invitationId: string,
): Promise<{ orgId: string; role: InviteRole }> {
  const invitation = await adapter.findOne({ model: "invitation", where: [{ field: "id", value: invitationId }] });
  const expires = invitation ? new Date(text(invitation.expiresAt)).getTime() : 0;
  const valid =
    invitation !== null &&
    invitation.status === "pending" &&
    expires > Date.now() &&
    text(invitation.email).toLowerCase() === user.email.trim().toLowerCase();
  if (!valid || !invitation) throw new ToolError(NOT_VALID); // one message for every reason
  const orgId = text(invitation.organizationId);
  const role: InviteRole = invitation.role === "admin" ? "admin" : "member";
  const already = await adapter.findOne({
    model: "member",
    where: [{ field: "organizationId", value: orgId }, { field: "userId", value: user.id }],
  });
  if (!already) {
    await adapter.create({
      model: "member",
      data: { organizationId: orgId, userId: user.id, role, createdAt: new Date() },
    });
  }
  await adapter.update({ model: "invitation", where: [{ field: "id", value: invitationId }], update: { status: "accepted" } });
  return { orgId, role };
}
