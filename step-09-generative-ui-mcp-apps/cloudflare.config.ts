import { bindings, defineConfig } from "cf/config";

// The Worker and everything it is allowed to reach. cf reads this file (it replaces wrangler.jsonc).
//
// The REPLACE_... IDs belong to resources that do not exist yet. SETUP.md creates each one
// and says which line to paste its ID into. Never reuse step 08's IDs: that step is still graded.
export default defineConfig({
  worker: {
    name: "learn-mcp-step-09",
    // This step was created on 2026-12-23, but cf is pinned to a release over 14 days old, and
    // the runtime inside it accepts dates up to 2026-12-21. Postgres drivers need Node.js APIs,
    // which any date from 2026-08-04 turns on by default.
    compatibilityDate: "2026-12-21",
    entrypoint: "src/index.ts",
    env: {
      BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-09.ismailahmedshahpk.workers.dev"),
      CIMD_ALLOWED_HOSTS: bindings.text("chatgpt.com,claude.ai"),
      // A secret: only its name is here. The value is set with: npx cf workers secrets update
      BETTER_AUTH_SECRET: bindings.secret(),
      // Sign-in data only. Its migrations are in migrations/ (cf takes the folder as --dir).
      AUTH_DB: bindings.d1({ name: "learn-mcp-step-09-auth", id: "REPLACE_WITH_D1_ID" }),
      // One Hyperdrive config per tenant database. The tenant router (src/router.ts) picks one.
      HYPERDRIVE: bindings.hyperdrive({ id: "REPLACE_WITH_SHARED_HYPERDRIVE_ID" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "REPLACE_WITH_ENTERPRISE_HYPERDRIVE_ID" }),
      // Cache for per-company settings (keys start with org:<companyId>:).
      SETTINGS_CACHE: bindings.kv({ id: "REPLACE_WITH_KV_ID" }),
      // Workers AI, for the bge-m3 embeddings model (src/embed.ts).
      AI: bindings.ai({}),
    },
  },
});
