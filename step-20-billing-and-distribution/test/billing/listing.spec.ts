// What the two directories ask of every tool (DISTRIBUTION.md), so that a new tool cannot forget it.
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { alice, callModern, setupAuthDb } from "../helpers";

type Listed = { name: string; title?: string; description: string; annotations: Record<string, unknown> };
const tools = async () => (await callModern(alice, "tools/list", {})).body.result.tools as Listed[];
beforeAll(() => setupAuthDb());

it("every tool has a title and says all three: does it read, destroy, reach outside", async () => {
  for (const { name, title, annotations } of await tools()) {
    expect(title, name).toBeTruthy();
    expect(annotations.title, name).toBe(title);
    for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"]) expect(annotations[hint], `${name} ${hint}`).toBeTypeOf("boolean");
  }
});

it("with UPGRADE_LINKS off no description speaks of an upgrade", async () => {
  const vars = env as unknown as { UPGRADE_LINKS: string };
  vars.UPGRADE_LINKS = "off";
  try {
    for (const { name, description } of await tools()) expect(description, name).not.toMatch(/upgrade|bigger plan|stripe/i);
  } finally {
    vars.UPGRADE_LINKS = "on";
  }
});
