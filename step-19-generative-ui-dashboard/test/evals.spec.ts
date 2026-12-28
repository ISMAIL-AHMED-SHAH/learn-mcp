// The eval prompts and the judge are code too: a wrong expected value would fail a right answer.
import { beforeAll, describe, expect, it } from "vitest";
import { matches, judge } from "../evals/match.mjs";
import prompts from "../evals/prompts.json";
import { alice, call, setupAuthDb } from "./helpers";

type Prompt = { id: number; who: string; prompt: string; tools: string[]; arguments?: Record<string, unknown>; widget: string | null; live?: boolean };
type Tool = { name: string; inputSchema: { properties?: Record<string, { enum?: string[]; items?: { enum?: string[] } }> }; annotations: { readOnlyHint?: boolean }; _meta?: any };
const all = prompts as Prompt[];

beforeAll(setupAuthDb);

describe("the eval prompts fit the server", () => {
  const tools = async () => new Map(((await call(alice, "tools/list", {})).body.result.tools as Tool[]).map((t) => [t.name, t]));

  it("there are 20, numbered, from managers and staff", () => {
    expect(all.map((p) => p.id)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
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
        expect(p.widget?.startsWith("dashboard") ?? false, `${p.id}: widget`).toBe(name === "show_dashboard");
        expect(Boolean(tool!._meta?.ui?.resourceUri) || p.widget === null || p.widget === "report progress", `${p.id}: widget`).toBe(true);
      }
    }
  });

  it("the live prompts only need read-only tools", async () => {
    const known = await tools();
    const live = all.filter((p) => p.live);
    expect(live.length).toBeGreaterThan(3);
    for (const name of live.flatMap((p) => p.tools)) expect(known.get(name)!.annotations.readOnlyHint, name).toBe(true);
  });
});

describe("the judge", () => {
  const test = { tools: ["list_orders"], arguments: { customer: { has: "ayesha" }, limit: 3 } };

  it("accepts extra fields and other upper and lower case, and refuses a wrong or missing value", () => {
    expect(judge(test, [{ name: "list_orders", input: { customer: "Ayesha Khan", limit: 3, cursor: "x" } }]).pass).toBe(true);
    expect(judge(test, [{ name: "list_orders", input: { customer: "Bilal", limit: 3 } }]).pass).toBe(false);
    expect(judge(test, [{ name: "list_orders", input: { customer: "Ayesha" } }]).pass).toBe(false);
  });

  it("looks at the first call only", () => {
    expect(judge(test, [{ name: "find_products", input: {} }, { name: "list_orders", input: { customer: "ayesha", limit: 3 } }])).toEqual({ pass: false, why: "called find_products" });
    expect(judge(test, []).pass).toBe(false);
  });

  it("knows the prompts that need no tool", () => {
    expect(judge({ tools: [] }, []).pass).toBe(true);
    expect(judge({ tools: [] }, [{ name: "list_orders", input: {} }]).pass).toBe(false);
  });

  it("finds each expected line in a list, in any order", () => {
    const wanted = [{ product: { has: "lamp" }, quantity: 2 }];
    expect(matches(wanted, [{ product: "Stapler", quantity: 1 }, { product: "Desk Lamp", quantity: 2 }])).toBe(true);
    expect(matches(wanted, [{ product: "Desk Lamp", quantity: 20 }])).toBe(false);
    expect(matches(wanted, "Desk Lamp")).toBe(false);
  });
});

