// The oracle comparison must be able to say no. This tests the comparison, with made-up numbers.
import { describe, expect, it } from "vitest";
import cases from "../verification/cases.json";
import oracle from "../verification/oracle.md?raw";
import { readAnswers, same, valueAt } from "../verification/match.mjs";

describe("the match rule", () => {
  it("money is the same to the cent, however it is written", () => {
    expect(same("money", "1,234.50", 1234.5)).toBe(true);
    expect(same("money", "0.30", 0.1 + 0.2)).toBe(true);
    expect(same("money", "1234.51", 1234.5)).toBe(false);
    expect(same("money", "0", 0)).toBe(true);
  });

  it("numbers, names and lists", () => {
    expect(same("number", "12", 12)).toBe(true);
    expect(same("number", "12", 13)).toBe(false);
    expect(same("text", "desk lamp", "Desk Lamp")).toBe(true);
    expect(same("text", "Desk", "Desk Lamp")).toBe(false);
    expect(same("list", "Ann, Bob", ["Ann", "Bob"])).toBe(true);
    expect(same("list", "Bob, Ann", ["Ann", "Bob"])).toBe(false);
    expect(same("list", "Ann", ["Ann", "Bob"])).toBe(false);
  });

  it("no answer from the server never matches, and a typing mistake is an error", () => {
    expect(same("money", "0", undefined)).toBe(false);
    expect(() => same("money", "about 12", 12)).toThrow("not a number");
    expect(() => same("number", "1,23", 123)).toThrow("not a number");
  });
});

it("finds the value in a result", () => {
  const result = { totals: { revenue: 5 }, rows: [{ label: "x", n: 1 }, { label: "y", n: 2 }] };
  expect(valueAt(result, "totals.revenue")).toBe(5);
  expect(valueAt(result, "rows.0.label")).toBe("x");
  expect(valueAt(result, "rows.*.label")).toEqual(["x", "y"]);
  expect(valueAt(result, "rows.label=y.n")).toBe(2);
  expect(valueAt(result, "rows.label=z.n")).toBeUndefined();
});

it("oracle.md asks the same questions as cases.json", () => {
  expect([...readAnswers(oracle).keys()]).toEqual(cases.map((c) => c.id));
  for (const c of cases) expect(oracle).toContain(`| ${c.id} | ${c.question} | ${c.user} |`);
});
