// The eval prompts and the judge are code too: a wrong expected value would fail a right answer.
import { beforeAll, describe, expect, it } from "vitest";
import { matches, judge } from "../evals/match.mjs";
import prompts from "../evals/prompts.json";
import { automatedVerdict, fingerprint, manualVerdict } from "../evals/verdict.mjs";
import { alice, call, setupAuthDb } from "./helpers";

type Prompt = { id: number; who: string; prompt: string; tools: string[]; arguments?: Record<string, unknown>; widget: string | null; live?: boolean };
type Tool = { name: string; inputSchema: { properties?: Record<string, { enum?: string[] }> }; annotations: { readOnlyHint?: boolean }; _meta?: any };
const all = prompts as Prompt[];

beforeAll(setupAuthDb);

describe("the eval prompts fit the server", () => {
  const tools = async () => new Map(((await call(alice, "tools/list", {})).body.result.tools as Tool[]).map((t) => [t.name, t]));

  it("there are 30, numbered, from managers and staff", () => {
    expect(all.map((p) => p.id)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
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
          const choices = tool!.inputSchema.properties![key].enum;
          if (choices) expect(choices).toContain(value);
        }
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


describe("the gate before production", () => {
  const sheet = (code: string, rows: string[][]) =>
    [`Tools: \`${code}\``, "", "| # | Prompt | Claude | ChatGPT |", "| --- | --- | --- | --- |", ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
  const good = [["1", "a \\| b", "pass", "pass (step 17)"], ["2", "c", "pass", "fail, no tool"]];
  const before = { claude: 2, chatgpt: 1 };

  it("lets a complete pass through that is as good as before", () => {
    expect(manualVerdict(sheet("ab12", good), "ab12", before, 2)).toEqual([]);
  });

  it("stops other tools, an empty result, a lower score and a missing prompt", () => {
    expect(manualVerdict(sheet("ab12", good), "ff00", before, 2)[0]).toContain("tools changed");
    expect(manualVerdict(sheet("not measured", good), "ab12", before, 2)[0]).toContain("tools changed");
    expect(manualVerdict(sheet("ab12", [good[0], ["2", "c", "", "pass"]]), "ab12", before, 2)).toEqual(["Claude has no result for 2"]);
    expect(manualVerdict(sheet("ab12", good), "ab12", { claude: 2, chatgpt: 2 }, 2)).toEqual(["ChatGPT passed 1 of 2, before it was 2"]);
    expect(manualVerdict(sheet("ab12", good), "ab12", before, 3)).toEqual(["the table has 2 prompts, not 3"]);
  });

  it("compares an automated run with the saved one, and does not pass without one", () => {
    expect(automatedVerdict({ choice: 28, live: 6 }, { choice: 28, live: 6 })).toEqual([]);
    expect(automatedVerdict({ choice: 27, live: 6 }, { choice: 28, live: 6 })).toHaveLength(1);
    expect(automatedVerdict({ choice: 30, live: 6 }, null)).toHaveLength(1);
  });

  it("one changed word in a description gives another code, the order of the tools does not", async () => {
    const tools = [{ name: "a", description: "x", inputSchema: { type: "object" } }, { name: "b", description: "y", inputSchema: {} }];
    const code = await fingerprint(tools);
    expect(code).toMatch(/^[0-9a-f]{16}$/);
    expect(await fingerprint([...tools].reverse())).toBe(code);
    expect(await fingerprint([{ ...tools[0], description: "x." }, tools[1]])).not.toBe(code);
    // A tool that only a widget calls is not in it.
    expect(await fingerprint([...tools, { name: "c", description: "z", inputSchema: {}, _meta: { ui: { visibility: ["app"] } } }])).toBe(code);
  });
});
