// The names of everything one environment owns. cloudflare.config.ts, the Worker, the scripts and the tests all
// read this file, so a name is never typed twice. No imports on purpose: Node scripts and the Worker both load it.

// THE ONE LINE TO CHANGE for another Cloudflare account: its workers.dev name (SETUP.md, part 2).
export const WORKERS_DEV = "CHANGE-ME";

export const ENVIRONMENTS = ["development", "staging", "production"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

const WORKERS: Record<Environment, string> = {
  development: "learn-mcp-step-21-dev", // runs on this computer only, and is never deployed
  staging: "learn-mcp-step-21-staging",
  production: "learn-mcp-step-21",
};

export function namesOf(environment: Environment) {
  const worker = WORKERS[environment];
  return {
    worker,
    url: environment === "development" ? "http://localhost:8787" : `https://${worker}.${WORKERS_DEV}.workers.dev`,
    signInDatabase: `${worker}-auth`,
    hyperdrive: worker,
  };
}
