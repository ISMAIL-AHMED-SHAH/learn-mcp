// The eval prompts are code too: a wrong expected tool would fail a right answer.
import { beforeAll, describe, expect, it } from "vitest";
import prompts from "../evals/prompts.json";
import { alice, call, setupAuthDb } from "./helpers";

type Prompt = { id: number; who: string; prompt: string; tools: string[]; arguments?: Record<string, unknown>; widget: string | null };
type Tool = { name: string; inputSchema: { properties?: Record<string, { enum?: string[]; items?: { enum?: string[] } }> }; _meta?: any };
const all = prompts as Prompt[];

beforeAll(setupAuthDb);

describe("the eval prompts fit the server", () => {
  const tools = async () => new Map(((await call(alice, "tools/list", {})).body.result.tools as Tool[]).map((t) => [t.name, t]));

  it("there are 25, numbered, from managers and staff", () => {
    expect(all.map((p) => p.id)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(new Set(all.map((p) => p.who))).toEqual(new Set(["manager", "staff"]));
  });

  it("every expected tool exists, the model may call it, and its arguments are real ones", async () => {
    const known = await tools();
    for (const p of all) {
      for (const name of p.tools) {
        const tool = known.get(name);
        expect(tool, `${p.id}: ${name}`).toBeDefined();
        expect(tool!._meta?.ui?.visibility ?? ["model"]).toContain("model");
        for (const [key, value] of Object.entries(p.arguments ?? {})) {
          expect(Object.keys(tool!.inputSchema.properties ?? {}), `${p.id}: ${name}.${key}`).toContain(key);
          const { enum: one, items } = tool!.inputSchema.properties![key];
          const choices = one ?? items?.enum;
          if (choices) for (const v of [value].flat()) expect(choices, `${p.id}: ${name}.${key}`).toContain(v);
        }
        if (p.widget) expect(tool!._meta?.ui?.resourceUri, `${p.id}: widget`).toBe(`ui://stockroom/${p.widget}.html`);
      }
    }
  });
});
