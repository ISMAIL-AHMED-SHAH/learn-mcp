import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

// KEY=value lines from a git-ignored file. Environment variables win.
function vars(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  const lines = readFileSync(file, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l));
  return Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
}

const local = { ...vars(".dev.vars"), ...vars(".dev.vars.owner") };
const setting = (name: string) => process.env[name] || local[name] || "";

// Local mode needs some connection string for the Hyperdrive binding to start.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ||=
  setting("DEV_DATABASE_URL") || "postgresql://user:password@localhost:5432/unused";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE ||=
  setting("DEV_DATABASE_URL") || "postgresql://user:password@localhost:5432/unused";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // Unit tests and CI need no network and no Cloudflare login: the AI binding stays off
      // and the deterministic test embedder is used instead.
      remoteBindings: false,
      miniflare: {
        bindings: {
          DEV_DATABASE_URL: setting("DEV_DATABASE_URL"),
          OWNER_DATABASE_URL: setting("OWNER_DATABASE_URL"),
          DB_OVER_WEBSOCKET: setting("DB_OVER_WEBSOCKET"),
          EMBEDDINGS: "test",
        },
      },
    }),
  ],
  // The test files share one Postgres database, so they run one after another.
  test: { testTimeout: 60000, hookTimeout: 120000, fileParallelism: false },
});
