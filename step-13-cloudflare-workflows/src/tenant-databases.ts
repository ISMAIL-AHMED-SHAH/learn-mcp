// The databases a company's data can live in. No imports on purpose: the Worker and the
// Node scripts (migrations, seeding) both read this one file, so they can never disagree.
//
// Each name is a Hyperdrive binding in cloudflare.config.ts. The shared database is the one in the
// Neon connection string itself. A dedicated database is a second database inside the same
// Neon branch (see TENANCY.md for why, and for how to move one to its own branch or project).
export const TENANT_BINDINGS = ["HYPERDRIVE", "HYPERDRIVE_ENTERPRISE"] as const;
export type TenantBinding = (typeof TENANT_BINDINGS)[number];

export const SHARED_BINDING: TenantBinding = "HYPERDRIVE";
export const DEDICATED_DATABASE = "stockroom_enterprise";

// null = "the database named in the connection string".
export const DATABASE_BY_BINDING: Record<TenantBinding, string | null> = {
  HYPERDRIVE: null,
  HYPERDRIVE_ENTERPRISE: DEDICATED_DATABASE,
};

export type Tier = "shared" | "enterprise";
