import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { createMetadataFetcher, isAllowedMetadataUrl, parseAllowedHosts } from "./cimd-fetch";
import { listCompanies, lookupRole } from "./identity";

export type AuthEnv = {
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  CIMD_ALLOWED_HOSTS?: string;
  AUTH_DB?: D1Database;
};

type PersonalCompanyUser = { id: string; name?: string | null; email: string };
type OrgApi = {
  api: {
    createOrganization(args: {
      body: { name: string; slug: string; userId: string };
    }): Promise<unknown>;
  };
};

// Every user belongs to at least one company. A first sign-in creates a personal one.
export async function ensurePersonalCompany(
  auth: OrgApi,
  db: D1Database,
  user: PersonalCompanyUser,
): Promise<void> {
  if ((await listCompanies(db, user.id)).length > 0) return;
  const label = (user.name || user.email).slice(0, 60);
  const slug = `company-${user.id}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  await auth.api.createOrganization({
    body: { name: `${label}'s company`, slug, userId: user.id },
  });
}

// Better Auth needs env (D1, secret, URL), so a new instance is built per request.
export function createAuth(env: AuthEnv, database: BetterAuthOptions["database"]) {
  const hosts = parseAllowedHosts(env.CIMD_ALLOWED_HOSTS);
  const d1 = env.AUTH_DB as D1Database;
  let self: OrgApi | undefined;

  const auth = betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database,
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
    databaseHooks: {
      user: {
        create: {
          after: async (user): Promise<void> => {
            if (self) await ensurePersonalCompany(self, d1, user);
          },
        },
      },
    },
    plugins: [
      organization({ creatorRole: "admin" }),
      jwt(),
      mcp({
        loginPage: "/login",
        consentPage: "/consent",
        resource: `${env.BETTER_AUTH_URL}/mcp`,
        postLogin: {
          page: "/select-company",
          // Consent is stored per company. The company must be one the user belongs to.
          consentReferenceId: async ({ user, session }) => {
            const orgId = (session as Record<string, unknown>).activeOrganizationId;
            if (typeof orgId !== "string" || !(await lookupRole(d1, user.id, orgId))) {
              throw new Error("No valid company was selected");
            }
            return orgId;
          },
          // Always ask which company this connection is for. On the way back from the
          // page, check again that the chosen company is really one of the user's.
          shouldRedirect: async ({ user, session, isContinuation }) => {
            if (!isContinuation) return true;
            const orgId = (session as Record<string, unknown>).activeOrganizationId;
            if (typeof orgId !== "string") return true;
            return (await lookupRole(d1, user.id, orgId)) === null;
          },
        },
        // Only the company goes into the token. The role is looked up on every request.
        customAccessTokenClaims: ({ referenceId }) => ({ org_id: referenceId ?? null }),
      }),
      cimd({
        fetchClientMetadataResource: createMetadataFetcher(hosts),
        isMetadataDocumentUrlAllowed: (url: string | URL) =>
          isAllowedMetadataUrl(String(url), hosts),
      }),
    ],
  });

  self = auth as unknown as OrgApi;
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;