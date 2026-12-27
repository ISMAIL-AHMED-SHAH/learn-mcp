// The names of everything one environment owns. cloudflare.config.ts, the Worker, the scripts and the tests all
// read this file, so staging can never be given a production name by a typing mistake.
//
// No imports on purpose: Node scripts and the Worker both load it. The step number keeps later steps, which start
// as a copy of this one, from taking this step's messages (a queue has one consumer).
export const ENVIRONMENTS = ["development", "staging", "production"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

const WORKERS: Record<Environment, string> = {
  development: "learn-mcp-step-18-dev", // runs on this computer only, and is never deployed
  staging: "learn-mcp-step-18-staging",
  production: "learn-mcp-step-18",
};

export function namesOf(environment: Environment) {
  const worker = WORKERS[environment];
  return {
    worker,
    url: environment === "development" ? "http://localhost:8787" : `https://${worker}.smile-mcp.workers.dev`,
    signInDatabase: `${worker}-auth`,
    settingsCache: `${worker}-settings`,
    hyperdrive: worker,
    reportWorkflow: `${worker}-sales-report`,
    importQueue: `${worker}-order-imports`,
    importDlq: `${worker}-order-imports-dlq`,
    // Events on their way to subscribers (src/event-delivery.ts). A queue of their own, so that a slow
    // receiver never holds up an import, and the other way round.
    eventQueue: `${worker}-events`,
    eventDlq: `${worker}-events-dlq`,
  };
}

// What a queue is for, whichever environment it belongs to. null: not one of ours.
export type QueueKind = "imports" | "imports-dlq" | "events" | "events-dlq";
export function queueKind(name: string): QueueKind | null {
  for (const environment of ENVIRONMENTS) {
    const names = namesOf(environment);
    if (name === names.importQueue) return "imports";
    if (name === names.importDlq) return "imports-dlq";
    if (name === names.eventQueue) return "events";
    if (name === names.eventDlq) return "events-dlq";
  }
  return null;
}
