import { bindings, defineConfig, exports, triggers } from "cf/config";
import { namesOf, type Environment } from "./src/environments.ts";

// The Worker and everything it is allowed to reach, once for each environment:
//   cf dev                        development   on this computer, never deployed
//   cf deploy --mode staging      staging       where a release is checked
//   cf deploy --mode production   production    customers
// Each environment has its own Worker, data and secrets. Nothing is shared: scripts/check-environments.mjs says so
// before every deploy.

// The IDs that SETUP.md creates, in the second Cloudflare account. An ID is not a secret. Zeros mean: not created yet,
// and then a deploy is refused.
const NO_ID = "00000000000000000000000000000000";
const IDS: Record<Environment, { signInDatabase: string; settingsCache: string; hyperdrive: string }> = {
  // Only names for local files. Nothing in Cloudflare has them, so development cannot be deployed by accident.
  development: { signInDatabase: "00000000-0000-4000-8000-000000000018", settingsCache: NO_ID, hyperdrive: NO_ID },
  staging: {
    signInDatabase: "8635e103-4e27-4950-95d3-b8c5487ad7c5",
    settingsCache: "d12b12f6669d46d0b7534763cff438d0",
    hyperdrive: "1abb94f40474435ea4717654dd7f4eda",
  },
  production: {
    signInDatabase: "5640d51d-fbf5-45bd-a9f3-a478c4807435",
    settingsCache: "f7d50a41e6b24d9797a5bce62b0baeb6",
    hyperdrive: "6c9e978e9a0e48ac9a26c5352746d237",
  },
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
      // This step was created on 2026-12-26, but cf is pinned to a release over 14 days old, and
      // the runtime inside it accepts dates up to 2026-12-21. Postgres drivers need Node.js APIs,
      // which any date from 2026-08-04 turns on by default.
      compatibilityDate: "2026-12-21",
      entrypoint: "src/index.ts",
      // The only public address is the one in BETTER_AUTH_URL. No extra address for each uploaded version.
      workersDev: true,
      previewUrls: false,
      // Neon is in Singapore (aws ap-southeast-1). One call makes several queries, so the Worker should run near the
      // database, not near the caller. RELEASE.md has the measurement that decides if this line stays.
      placement: { region: "aws:ap-southeast-1" },
      // Off by default. Without it nothing shows whether an app read a skill (see SKILLS.md).
      // Sign-in addresses carry one-time codes, so the part after "?" is never stored.
      // Traces need their own switch: "enabled" alone turns on only the logs. Every request is kept, which is fine for
      // a class project. A busy server would keep a part of them (headSamplingRate). See OBSERVABILITY.md.
      observability: { enabled: true, redactQueryString: true, traces: { enabled: true } },
      // Creates the class's storage on the first deploy. It replaces Wrangler's "migrations" list.
      // Adding or removing a class here makes a rollback to an older version impossible (RELEASE.md).
      exports: {
        UserState: exports.durableObject({ storage: "sqlite" }),
        // The report Workflow (src/report-workflow.ts). The name keeps environments from sharing its runs.
        SalesReport: exports.workflow({ name: names.reportWorkflow }),
      },
      // This Worker also CONSUMES the queues it sends to: src/index.ts has a queue() handler.
      triggers: [
        triggers.queue({
          name: names.importQueue,
          // One message already holds 50 rows, so 5 messages are up to 250 rows in one run.
          maxBatchSize: 5,
          // Start after 2 seconds even if fewer than 5 messages are waiting: a user is watching.
          maxBatchTimeout: 2,
          // Two runs at a time at most, so a big import cannot crowd the chat out of Neon.
          maxConcurrency: 2,
          // After the first try. src/import-consumer.ts chooses the waits: 10, 20, 40, 80 and 160 seconds.
          maxRetries: 5,
          // Where a message goes after the last retry. Without this line it would be deleted.
          deadLetterQueue: names.importDlq,
        }),
        // The dead-letter queue has a consumer too: it writes the rows down as failed, so the import can end.
        // If Neon is away, it keeps trying for hours. Unread messages are deleted after 24 hours (free plan).
        triggers.queue({ name: names.importDlq, maxBatchSize: 5, maxBatchTimeout: 5, maxConcurrency: 1, maxRetries: 20 }),
        // Events for subscribers (src/event-delivery.ts). One message is one POST to one address, so a slow
        // receiver delays its own message, not the others: the messages of a batch run side by side.
        triggers.queue({
          name: names.eventQueue, maxBatchSize: 5, maxBatchTimeout: 1, maxConcurrency: 3,
          // After the first try, with waits of 10, 30, 90 and 270 seconds: about 7 minutes in all.
          maxRetries: 4,
          deadLetterQueue: names.eventDlq,
        }),
        triggers.queue({ name: names.eventDlq, maxBatchSize: 5, maxBatchTimeout: 5, maxConcurrency: 1, maxRetries: 20 }),
        // Once an hour, look for saved events that were never published. It is a safety net: normally the
        // tool that saved the event starts the delivery itself. Every run wakes the Neon database, so not more often.
        // Production only: the free plan allows 5 of these in an account, and the earlier steps use 3.
        ...(environment === "production" ? [triggers.scheduled({ schedule: "17 * * * *" })] : []),
      ],
      env: {
        ENVIRONMENT: bindings.text(environment),
        // Which uploaded version is answering. /version shows it, so a release can be checked.
        VERSION: bindings.versionMetadata(),
        // This server's own address. Tokens are made for exactly this address.
        BETTER_AUTH_URL: bindings.text(names.url),
        CIMD_ALLOWED_HOSTS: bindings.text("chatgpt.com,claude.ai"),
        // A secret: only its name is here. Each environment has its own value (SETUP.md).
        BETTER_AUTH_SECRET: bindings.secret(),
        // Signs the confirmations (src/confirm.ts). Its own key, so that it can be changed without signing anyone out.
        CONFIRM_SECRET: bindings.secret(),
        // Sign-in data only. Its migrations are in migrations/ (cf takes the folder as --dir).
        AUTH_DB: bindings.d1({ name: names.signInDatabase, id: ids.signInDatabase }),
        // One Hyperdrive config per tenant database. The tenant router (src/router.ts) picks one.
        HYPERDRIVE: bindings.hyperdrive({ id: ids.hyperdrive, dev }),
        // HYPERDRIVE_ENTERPRISE is left out: the free plan allows 10 configs in an account, and later steps need theirs.
        // No company that can sign in here is on the enterprise tier, and one that was moved there would be refused, never sent to the shared database (src/db.ts). See TENANCY.md.
        // Cache for per-company settings (keys start with org:<companyId>:).
        SETTINGS_CACHE: bindings.kv({ id: ids.settingsCache }),
        // One object per user of a company: the draft order and the rate limit (src/user-state.ts).
        // The class is in this same Worker, so the binding names this Worker.
        USER_STATE: bindings.durableObject({ worker: names.worker, exportName: "UserState" }),
        // Where bulk_import_orders sends its rows.
        ORDER_IMPORTS: bindings.queue({ name: names.importQueue }),
        // Where a saved event is announced, and from where it goes to each subscriber.
        EVENTS: bindings.queue({ name: names.eventQueue }),
        // How the report tools start a run, look at it and send it the approval.
        SALES_REPORTS: bindings.workflow({ name: names.reportWorkflow, worker: names.worker, exportName: "SalesReport" }),
        // Workers AI, for the bge-m3 embeddings model (src/embed.ts).
        AI: bindings.ai({}),
      },
    },
  };
});
