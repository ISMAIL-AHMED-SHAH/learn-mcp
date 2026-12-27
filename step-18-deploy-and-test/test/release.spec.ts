// A wrong rollback at the worst moment is the last thing anybody needs, so the choice of the version is tested.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { listOf, rollbackTarget, split } from "../scripts/release-plan.mjs";
import { namesOf, queueKind } from "../src/environments";
import { version } from "../package.json";

const all = (id: string) => ({ versions: [{ version_id: id, percentage: 100 }] });
const part = (fresh: string, old: string) => ({ versions: [{ version_id: fresh, percentage: 10 }, { version_id: old, percentage: 90 }] });

describe("a gradual release", () => {
  it("gives the new version 10 percent and leaves the rest with the live one", () => {
    expect(split([all("v1")], "v2", 10)).toEqual([{ version_id: "v2", percentage: 10 }, { version_id: "v1", percentage: 90 }]);
  });

  it("refuses to start in the middle of another release, twice, or with nothing live", () => {
    expect(() => split([part("v2", "v1"), all("v1")], "v3", 10)).toThrow("halfway");
    expect(() => split([all("v2")], "v2", 10)).toThrow("already");
    expect(() => split([], "v1", 10)).toThrow("by hand");
  });
});

describe("a rollback", () => {
  it("goes back to the version that was live before, halfway or after the release", () => {
    expect(rollbackTarget([part("v2", "v1"), all("v1")])).toBe("v1");
    expect(rollbackTarget([all("v2"), part("v2", "v1"), all("v1")])).toBe("v1");
    expect(rollbackTarget([all("v3"), part("v3", "v2"), all("v2"), part("v2", "v1"), all("v1")])).toBe("v2");
  });

  it("says so when there is nothing to go back to", () => {
    expect(() => rollbackTarget([all("v1")])).toThrow("no older version");
    expect(() => rollbackTarget([])).toThrow("no older version");
  });
});

it("an answer that is not a list is an error, not an empty list", () => {
  expect(listOf({ items: [1] }, "items")).toEqual([1]);
  expect(listOf([1], "items")).toEqual([1]);
  expect(() => listOf({ error: "x" }, "items")).toThrow("something else than a list");
});

describe("the environments", () => {
  it("a queue belongs to its job in each environment, and an unknown one to none", () => {
    for (const environment of ["development", "staging", "production"] as const) {
      const names = namesOf(environment);
      expect([names.importQueue, names.importDlq, names.eventQueue, names.eventDlq].map(queueKind)).toEqual(["imports", "imports-dlq", "events", "events-dlq"]);
    }
    expect(queueKind("learn-mcp-step-17-events")).toBeNull();
  });

  it("/version says what is running, and nothing else", async () => {
    const answer = await exports.default.fetch(new Request("http://localhost:8787/version"));
    const body = (await answer.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ version, environment: "development" });
    expect(Object.keys(body).sort()).toEqual(["environment", "id", "tag", "version"]);
  });
});
