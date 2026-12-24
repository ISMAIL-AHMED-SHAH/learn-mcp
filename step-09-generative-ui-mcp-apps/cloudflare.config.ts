import { bindings, defineConfig } from "cf/config";

// The Worker and everything it is allowed to reach. cf reads this file (it replaces wrangler.jsonc).
//
// The REPLACE_... IDs belong to resources that do not exist yet. SETUP.md creates each one
// and says which line to paste its ID into. Never reuse step 08's IDs: that step is still graded.
// cf dev needs an address here before it starts, but local runs never use it: they connect with
// DEV_DATABASE_URL from .dev.vars (see src/db.ts). It is not a real server or password.
const dev = { connectionString: "postgresql://user:password@localhost:5432/unused" };

const LIVE_URL = "https://learn-mcp-step-09.ismailahmedshahpk.workers.dev";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "learn-mcp-step-09",
    // This step was created on 2026-12-23, but cf is pinned to a release over 14 days old, and
    // the runtime inside it accepts dates up to 2026-12-21. Postgres drivers need Node.js APIs,
    // which any date from 2026-08-04 turns on by default.
    compatibilityDate: "2026-12-21",
    entrypoint: "src/index.ts",
    env: {
      // This server's own address. "npm run dev" runs in development mode, on this computer.
      BETTER_AUTH_URL: bindings.text(mode === "development" ? "http://localhost:8787" : LIVE_URL),
      CIMD_ALLOWED_HOSTS: bindings.text("chatgpt.com,claude.ai"),
      // A secret: only its name is here. The value is set with: npx cf workers secrets update
      BETTER_AUTH_SECRET: bindings.secret(),
      // Sign-in data only. Its migrations are in migrations/ (cf takes the folder as --dir).
      AUTH_DB: bindings.d1({ name: "learn-mcp-step-09-auth", id: "58158910-1bdc-4672-bf81-5dc34619a0df" }),
      // One Hyperdrive config per tenant database. The tenant router (src/router.ts) picks one.
      HYPERDRIVE: bindings.hyperdrive({ id: "78f615cf5c6f4823812ba1389e8dd683", dev }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "f9c8d4bb50bc444ba43fede2f3168ee7", dev }),
      // Cache for per-company settings (keys start with org:<companyId>:).
      SETTINGS_CACHE: bindings.kv({ id: "e18b11de714046698f81454595946a44" }),
      // Workers AI, for the bge-m3 embeddings model (src/embed.ts).
      AI: bindings.ai({}),
    },
  },
}));
