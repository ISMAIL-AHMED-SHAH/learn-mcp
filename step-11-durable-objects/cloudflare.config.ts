import { bindings, defineConfig, exports } from "cf/config";

// The Worker and everything it is allowed to reach. cf reads this file (it replaces wrangler.jsonc).
//
// The IDs below belong to step 11 only. SETUP.md creates each resource
// and says which line to paste its ID into. Never reuse step 10's IDs: that step is still graded.
// cf dev needs an address here before it starts, but local runs never use it: they connect with
// DEV_DATABASE_URL from .dev.vars (see src/db.ts). It is not a real server or password.
const dev = { connectionString: "postgresql://user:password@localhost:5432/unused" };

const LIVE_URL = "https://learn-mcp-step-11.ismailahmedshahpk.workers.dev";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "learn-mcp-step-11",
    // This step was created on 2026-12-24, but cf is pinned to a release over 14 days old, and
    // the runtime inside it accepts dates up to 2026-12-21. Postgres drivers need Node.js APIs,
    // which any date from 2026-08-04 turns on by default.
    compatibilityDate: "2026-12-21",
    entrypoint: "src/index.ts",
    // Off by default. Without it nothing shows whether an app read a skill (see SKILLS.md).
    // Sign-in addresses carry one-time codes, so the part after "?" is never stored.
    observability: { enabled: true, redactQueryString: true },
    // Creates the class's storage on the first deploy. It replaces Wrangler's "migrations" list.
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      // This server's own address. "npm run dev" runs in development mode, on this computer.
      BETTER_AUTH_URL: bindings.text(mode === "development" ? "http://localhost:8787" : LIVE_URL),
      CIMD_ALLOWED_HOSTS: bindings.text("chatgpt.com,claude.ai"),
      // A secret: only its name is here. The value is set with: npx cf workers secrets update
      BETTER_AUTH_SECRET: bindings.secret(),
      // Sign-in data only. Its migrations are in migrations/ (cf takes the folder as --dir).
      AUTH_DB: bindings.d1({ name: "learn-mcp-step-11-auth", id: "PASTE_D1_ID" }),
      // One Hyperdrive config per tenant database. The tenant router (src/router.ts) picks one.
      HYPERDRIVE: bindings.hyperdrive({ id: "PASTE_HYPERDRIVE_ID", dev }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "PASTE_ENTERPRISE_HYPERDRIVE_ID", dev }),
      // Cache for per-company settings (keys start with org:<companyId>:).
      SETTINGS_CACHE: bindings.kv({ id: "PASTE_KV_ID" }),
      // One object per user of a company: the draft order and the rate limit (src/user-state.ts).
      // The class is in this same Worker, so the binding names this Worker.
      USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-11", exportName: "UserState" }),
      // Workers AI, for the bge-m3 embeddings model (src/embed.ts).
      AI: bindings.ai({}),
    },
  },
}));
