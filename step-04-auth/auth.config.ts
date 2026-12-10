// Only for the Better Auth CLI (npx auth generate). It needs a config it can run in Node,
// where there is no D1, so it uses a throwaway in-memory SQLite database to read the schema.
import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./src/auth";

export const auth = createAuth(
  {
    BETTER_AUTH_URL: "http://localhost:8787",
    BETTER_AUTH_SECRET: "cli-schema-generation-only-not-a-real-secret",
    CIMD_ALLOWED_HOSTS: "chatgpt.com",
  },
  new DatabaseSync(":memory:"),
);