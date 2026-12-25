import { bindings, defineConfig, exports, triggers } from "cf/config";
import { IMPORT_DLQ, IMPORT_QUEUE } from "./src/queue-names.ts";

// The Worker and everything it is allowed to reach. cf reads this file (it replaces wrangler.jsonc).
//
// The IDs below belong to step 14 only, in a second Cloudflare account. SETUP.md creates each resource
// and says which line to paste its ID into. Never reuse step 13's IDs: that step is still graded.
// cf dev needs an address here before it starts, but local runs never use it: they connect with
// DEV_DATABASE_URL from .dev.vars (see src/db.ts). It is not a real server or password.
const dev = { connectionString: "postgresql://user:password@localhost:5432/unused" };

const LIVE_URL = "https://learn-mcp-step-14.smile-mcp.workers.dev";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "learn-mcp-step-14",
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
      // The report Workflow (src/report-workflow.ts). The name keeps later steps from sharing its runs.
      SalesReport: exports.workflow({ name: "learn-mcp-step-14-sales-report" }),
    },
    // This Worker also CONSUMES the queues it sends to: src/index.ts has a queue() handler.
    triggers: [
      triggers.queue({
        name: IMPORT_QUEUE,
        // One message already holds 50 rows, so 5 messages are up to 250 rows in one run.
        maxBatchSize: 5,
        // Start after 2 seconds even if fewer than 5 messages are waiting: a user is watching.
        maxBatchTimeout: 2,
        // Two runs at a time at most, so a big import cannot crowd the chat out of Neon.
        maxConcurrency: 2,
        // After the first try. src/import-consumer.ts chooses the waits: 10, 20, 40, 80 and 160 seconds.
        maxRetries: 5,
        // Where a message goes after the last retry. Without this line it would be deleted.
        deadLetterQueue: IMPORT_DLQ,
      }),
      // The dead-letter queue has a consumer too: it writes the rows down as failed, so the import can end.
      // If Neon is away, it keeps trying for hours. Unread messages are deleted after 24 hours (free plan).
      triggers.queue({ name: IMPORT_DLQ, maxBatchSize: 5, maxBatchTimeout: 5, maxConcurrency: 1, maxRetries: 20 }),
    ],
    env: {
      // This server's own address. "npm run dev" runs in development mode, on this computer.
      BETTER_AUTH_URL: bindings.text(mode === "development" ? "http://localhost:8787" : LIVE_URL),
      CIMD_ALLOWED_HOSTS: bindings.text("chatgpt.com,claude.ai"),
      // A secret: only its name is here. The value is set with: npx cf workers secrets update
      BETTER_AUTH_SECRET: bindings.secret(),
      // Sign-in data only. Its migrations are in migrations/ (cf takes the folder as --dir).
      AUTH_DB: bindings.d1({ name: "learn-mcp-step-14-auth", id: "f9769f75-1238-4089-a68c-ff025702cc5d" }),
      // One Hyperdrive config per tenant database. The tenant router (src/router.ts) picks one.
      HYPERDRIVE: bindings.hyperdrive({ id: "e75d941e47b742b0b3fb5d2a61ffaf3f", dev }),
      // HYPERDRIVE_ENTERPRISE is left out on the live server: the free plan allows 10 configs in
      // an account, and later steps need theirs, so this step uses one, not two. No company that can sign in here is on the enterprise tier, and one that
      // was moved there would be refused, never sent to the shared database (src/db.ts). See TENANCY.md.
      // Cache for per-company settings (keys start with org:<companyId>:).
      SETTINGS_CACHE: bindings.kv({ id: "e48e339b9e43466a9a429440e0cf5cfd" }),
      // One object per user of a company: the draft order and the rate limit (src/user-state.ts).
      // The class is in this same Worker, so the binding names this Worker.
      USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-14", exportName: "UserState" }),
      // Where bulk_import_orders sends its rows. Only this step uses the queue: a queue has one consumer,
      // so another step with the same name would take these messages.
      ORDER_IMPORTS: bindings.queue({ name: IMPORT_QUEUE }),
      // How the report tools start a run, look at it and send it the approval.
      SALES_REPORTS: bindings.workflow({
        name: "learn-mcp-step-14-sales-report", worker: "learn-mcp-step-14", exportName: "SalesReport",
      }),
      // Workers AI, for the bge-m3 embeddings model (src/embed.ts).
      AI: bindings.ai({}),
    },
  },
}));
