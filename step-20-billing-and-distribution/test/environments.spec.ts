// The names of the queues, and what /version says.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { namesOf, queueKind } from "../src/environments";
import { version } from "../package.json";

describe("the environments", () => {
  it("a queue belongs to its job in each environment, and an unknown one to none", () => {
    for (const environment of ["development", "production"] as const) {
      const names = namesOf(environment);
      expect([names.importQueue, names.importDlq, names.eventQueue, names.eventDlq].map(queueKind)).toEqual(["imports", "imports-dlq", "events", "events-dlq"]);
    }
    expect(queueKind("learn-mcp-step-18-events")).toBeNull();
  });

  it("/version says what is running, and nothing else", async () => {
    const answer = await exports.default.fetch(new Request("http://localhost:8787/version"));
    const body = (await answer.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ version, environment: "development" });
    expect(Object.keys(body).sort()).toEqual(["environment", "id", "tag", "version"]);
  });
});
