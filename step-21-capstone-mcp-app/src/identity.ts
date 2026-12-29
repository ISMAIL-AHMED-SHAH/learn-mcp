// Who is calling: the verified user, the company they chose when they connected,
// and their CURRENT role. The role is read from the database on every request,
// never copied from the token, so removing or demoting someone works on their next call.

export type Identity = { userId: string; orgId: string; role: string };
export type Company = { id: string; name: string; role: string };
export type Member = { userId: string; name: string; email: string; role: string };

const ADMIN_ROLES = ["admin", "owner"];

// Better Auth can store several roles in one string, like "admin,member".
export function isAdmin(role: string): boolean {
  return role.split(",").some((r) => ADMIN_ROLES.includes(r.trim()));
}

export async function lookupRole(
  db: D1Database,
  userId: string,
  orgId: string,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT "role" FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2 LIMIT 1')
    .bind(userId, orgId)
    .first<{ role: string }>();
  return row?.role ?? null;
}

export async function listCompanies(db: D1Database, userId: string): Promise<Company[]> {
  const { results } = await db
    .prepare(
      'SELECT o."id" AS id, o."name" AS name, m."role" AS role FROM "member" m JOIN "organization" o ON o."id" = m."organizationId" WHERE m."userId" = ?1 ORDER BY o."name"',
    )
    .bind(userId)
    .all<Company>();
  return results;
}

export async function listMembers(db: D1Database, orgId: string): Promise<Member[]> {
  const { results } = await db
    .prepare(
      'SELECT u."id" AS userId, u."name" AS name, u."email" AS email, m."role" AS role FROM "member" m JOIN "user" u ON u."id" = m."userId" WHERE m."organizationId" = ?1 ORDER BY u."name" LIMIT 200',
    )
    .bind(orgId)
    .all<Member>();
  return results;
}

// People are stored by ID. Their names are looked up when an answer is made, so a new name shows everywhere at once.
export async function namesIn(db: D1Database, orgId: string): Promise<(id: unknown) => string | null> {
  const names = new Map((await listMembers(db, orgId)).map((m) => [m.userId, m.name]));
  return (id) => {
    if (typeof id !== "string") return null;
    return id === SAMPLE_USER ? "sample data" : (names.get(id) ?? "someone who left the company");
  };
}
export const SAMPLE_USER = "sample-data"; // wrote the rows of src/seed.ts
