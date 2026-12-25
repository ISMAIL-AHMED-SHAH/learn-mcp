import { bindings, defineConfig, exports, triggers } from "cf/config";
import { EVENT_DLQ, EVENT_QUEUE, IMPORT_DLQ, IMPORT_QUEUE } from "./src/queue-names.ts";

// The Worker and everything it is allowed to reach. cf reads this file (it replaces wrangler.jsonc).
//
// The IDs below belong to step 17 only, in the second Cloudflare account. An ID of zeros is not created yet:
// SETUP.md creates each resource and says which line to paste its ID into. Never reuse step 16's IDs: that
// step is still graded.
// cf dev needs an address here before it starts, but local runs never use it: they connect with
// DEV_DATABASE_URL from .dev.vars (see src/db.ts). It is not a real server or password.
const dev = { connectionString: "postgresql://user:password@localhost:5432/unused" };

const LIVE_URL = "https://learn-mcp-step-17.smile-mcp.workers.dev";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "learn-mcp-step-17",
    // This step was created on 2026-12-25, but cf is pinned to a release over 14 days old, and
    // the runtime inside it accepts dates up to 2026-12-21. Postgres drivers need Node.js APIs,
    // which any date from 2026-08-04 turns on by default.
    compatibilityDate: "2026-12-21",
    entrypoint: "src/index.ts",
    // Off by default. Without it nothing shows whether an app read a skill (see SKILLS.md).
    // Sign-in addresses carry one-time codes, so the part after "?" is never stored.
    // Traces need their own switch: "enabled" alone turns on only the logs. Every request is kept, which is fine for
    // a class project. A busy server would keep a part of them (headSamplingRate). See OBSERVABILITY.md.
    observability: { enabled: true, redactQueryString: true, traces: { enabled: true } },
    // Creates the class's storage on the first deploy. It replaces Wrangler's "migrations" list.
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
      // The report Workflow (src/report-workflow.ts). The name keeps later steps from sharing its runs.
      SalesReport: exports.workflow({ name: "learn-mcp-step-17-sales-report" }),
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
      // Events for subscribers (src/event-delivery.ts). One message is one POST to one address, so a slow
      // receiver delays its own message, not the others: the messages of a batch run side by side.
      triggers.queue({
        name: EVENT_QUEUE, maxBatchSize: 5, maxBatchTimeout: 1, maxConcurrency: 3,
        // After the first try, with waits of 10, 30, 90 and 270 seconds: about 7 minutes in all.
        maxRetries: 4,
        deadLetterQueue: EVENT_DLQ,
      }),
      triggers.queue({ name: EVENT_DLQ, maxBatchSize: 5, maxBatchTimeout: 5, maxConcurrency: 1, maxRetries: 20 }),
      // Once an hour, look for saved events that were never published. It is a safety net: normally the
      // tool that saved the event starts the delivery itself. Every run wakes the Neon database, so not more often.
      triggers.scheduled({ schedule: "17 * * * *" }),
    ],
    env: {
      // This server's own address. "npm run dev" runs in development mode, on this computer.
      BETTER_AUTH_URL: bindings.text(mode === "development" ? "http://localhost:8787" : LIVE_URL),
      CIMD_ALLOWED_HOSTS: bindings.text("chatgpt.com,claude.ai"),
      // A secret: only its name is here. The value is set with: npx cf workers secrets update
      BETTER_AUTH_SECRET: bindings.secret(),
      // Signs the confirmations (src/confirm.ts). Its own key, so that it can be changed without signing anyone out.
      CONFIRM_SECRET: bindings.secret(),
      // Sign-in data only. Its migrations are in migrations/ (cf takes the folder as --dir).
      AUTH_DB: bindings.d1({ name: "learn-mcp-step-17-auth", id: "0b314826-538c-4ee7-8608-e7fb788835e3" }),
      // One Hyperdrive config per tenant database. The tenant router (src/router.ts) picks one.
      HYPERDRIVE: bindings.hyperdrive({ id: "00000000000000000000000000000000", dev }),
      // HYPERDRIVE_ENTERPRISE is left out on the live server: the free plan allows 10 configs in
      // an account, and later steps need theirs, so this step uses one, not two.
      // No company that can sign in here is on the enterprise tier, and one that was moved there would be refused, never sent to the shared database (src/db.ts). See TENANCY.md.
      // Cache for per-company settings (keys start with org:<companyId>:).
      SETTINGS_CACHE: bindings.kv({ id: "057b0de7e3d84c7bb51c40719fd98d72" }),
      // One object per user of a company: the draft order and the rate limit (src/user-state.ts).
      // The class is in this same Worker, so the binding names this Worker.
      USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-17", exportName: "UserState" }),
      // Where bulk_import_orders sends its rows. Only this step uses the queue: a queue has one consumer,
      // so another step with the same name would take these messages.
      ORDER_IMPORTS: bindings.queue({ name: IMPORT_QUEUE }),
      // Where a saved event is announced, and from where it goes to each subscriber.
      EVENTS: bindings.queue({ name: EVENT_QUEUE }),
      // How the report tools start a run, look at it and send it the approval.
      SALES_REPORTS: bindings.workflow({
        name: "learn-mcp-step-17-sales-report", worker: "learn-mcp-step-17", exportName: "SalesReport",
      }),
      // Workers AI, for the bge-m3 embeddings model (src/embed.ts).
      AI: bindings.ai({}),
    },
  },
}));
