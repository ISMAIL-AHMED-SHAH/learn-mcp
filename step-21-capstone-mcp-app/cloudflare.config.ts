import { bindings, defineConfig, exports } from "cf/config";
import { namesOf, type Environment } from "./src/environments.ts";

// The Worker and everything it is allowed to reach, once for each environment:
//   cf dev                        development   on this computer, never deployed
//   cf deploy --mode staging      staging       where a release is checked
//   cf deploy --mode production   production    customers
// Each environment has its own Worker, data and secrets. scripts/check-environments.mjs checks it before every deploy.

// scripts/create-resources.mjs writes these. An ID is not a secret. Zeros mean: not created yet, and then a deploy is refused.
const NO_ID = "00000000000000000000000000000000";
const IDS: Record<Environment, { signInDatabase: string; hyperdrive: string }> = {
  // Only names for local files. Nothing in Cloudflare has them, so development cannot be deployed by accident.
  development: { signInDatabase: "00000000-0000-4000-8000-000000000021", hyperdrive: NO_ID },
  staging: { signInDatabase: "5ad1d650-c5e0-40bb-9bac-35d470cb9f25", hyperdrive: "99f561554edf42c2af17f8b3ba69ff37" },
  production: { signInDatabase: "f086d986-b87b-4908-b260-7def8022b5ca", hyperdrive: "67b5654de2774954b8fe26e5333f2a46" },
};

// cf dev needs an address here before it starts, but local runs never use it: they connect with
// DEV_DATABASE_URL from .dev.vars (see src/db.ts). It is not a real server or password.
const dev = { connectionString: "postgresql://user:password@localhost:5432/unused" };

function environmentOf(mode: string | undefined): Environment {
  switch (mode) {
    case "staging":
    case "production":
      return mode;
    case "development":
    case "test": // Vitest
    case undefined: // commands that build nothing, such as cf workers types
      return "development";
    default:
      // A typing mistake such as "prod" must not quietly become some other environment.
      throw new Error(`Unknown mode "${mode}". Use development, staging or production.`);
  }
}

export default defineConfig(({ mode }) => {
  const environment = environmentOf(mode);
  const names = namesOf(environment);
  const ids = IDS[environment];
  return {
    worker: {
      name: names.worker,
      // This step was created on 2026-12-29, but cf is pinned to a release over 14 days old, and the runtime inside it
      // accepts dates up to 2026-12-21. Postgres drivers need Node.js APIs, which that date turns on by default.
      compatibilityDate: "2026-12-21",
      entrypoint: "src/index.ts",
      // The only public address is the one in BETTER_AUTH_URL. No extra address for each uploaded version.
      workersDev: true,
      previewUrls: false,
      // Neon is in Singapore (aws ap-southeast-1). One call makes several queries, so the Worker should run near the
      // database, not near the caller. Measured in step 18: 45 ms for a question with it, 1,510 ms without.
      placement: { region: "aws:ap-southeast-1" },
      // Sign-in addresses carry one-time codes, so the part after "?" is never stored.
      // Traces need their own switch: "enabled" alone turns on only the logs.
      observability: { enabled: true, redactQueryString: true, traces: { enabled: true } },
      // Adding or removing a class here makes a rollback to an older version impossible (RELEASE.md).
      exports: { UserState: exports.durableObject({ storage: "sqlite" }) },
      env: {
        ENVIRONMENT: bindings.text(environment),
        // Which uploaded version is answering. /version shows it, so a release can be checked.
        VERSION: bindings.versionMetadata(),
        // This server's own address. Tokens are made for exactly this address.
        BETTER_AUTH_URL: bindings.text(names.url),
        CIMD_ALLOWED_HOSTS: bindings.text("chatgpt.com,claude.ai"),
        // Secrets: only their names are here. Each environment has its own values (scripts/first-deploy.mjs).
        BETTER_AUTH_SECRET: bindings.secret(),
        // Signs the confirmations (src/confirm.ts). Its own key, so that it can be changed without signing anyone out.
        CONFIRM_SECRET: bindings.secret(),
        // Sign-in data only. Its migrations are in migrations/.
        AUTH_DB: bindings.d1({ name: names.signInDatabase, id: ids.signInDatabase }),
        // The business database in Neon, as the connector role.
        HYPERDRIVE: bindings.hyperdrive({ id: ids.hyperdrive, dev }),
        // One object per user of a company: the draft order and the call limit (src/user-state.ts).
        USER_STATE: bindings.durableObject({ worker: names.worker, exportName: "UserState" }),
      },
    },
  };
});
