// The CSV reader and the row check. No database and no queue.
import { describe, expect, it } from "vitest";
import { checkRow, MAX_IMPORT_ROWS, parseCsv } from "../src/csv";
import { importBody, ROWS_PER_MESSAGE, sendGroups, toMessages } from "../src/import-messages";

const HEAD = "customer_email,order_date,product,quantity";
const envelope = { orgId: "test-a", userId: "u-alice", requestId: "r" };

describe("the file", () => {
  it("reads quotes, commas, doubled quotes, Windows line endings, a BOM and empty lines", () => {
    const { columns, rows } = parseCsv(`\uFEFFProduct,Quantity,customer_email,order_date\r\n"Desk, ""big""",2,a@b.c,2025-01-02\r\n\r\nStapler, 1 ,a@b.c,2025-01-03\r\n`);
    expect(columns).toEqual(["product", "quantity", "customer_email", "order_date"]);
    // Row numbers are those of a spreadsheet: the empty line 3 is skipped, not renumbered.
    expect(rows).toEqual([
      { row: 2, cells: ['Desk, "big"', "2", "a@b.c", "2025-01-02"] },
      { row: 4, cells: ["Stapler", "1", "a@b.c", "2025-01-03"] },
    ]);
  });

  it.each([
    ["a missing column", "customer_email,product,quantity\na,b,1", /Missing: order_date/],
    ["a company column", `${HEAD},company\na,b,c,1,test-b`, /Not allowed: "company"/],
    ["an org_id column", `${HEAD},org_id\na,b,c,1,test-b`, /Not allowed: "org_id"/],
    ["the same column twice", `${HEAD},quantity\na,b,c,1,1`, /each once/],
    ["semicolons", "customer_email;order_date;product;quantity\na;b;c;1", /separated by commas/],
    ["no rows", `${HEAD}\n\n`, /no rows/],
    ["an open quote", `${HEAD}\n"a,b,c,1`, /never closed/],
    ["binary data", `${HEAD}\n\u0000,b,c,1`, /control characters/],
    ["too many rows", `${HEAD}\n${"a,b,c,1\n".repeat(MAX_IMPORT_ROWS + 1)}`, /at most 1000/],
  ])("refuses %s", (_what, csv, message) => expect(() => parseCsv(csv)).toThrow(message));
});

describe("a row", () => {
  const check = (line: string, head = HEAD) => {
    const { columns, rows } = parseCsv(`${head}\n${line}`);
    return checkRow(columns, rows[0]);
  };
  it("accepts a good one, with or without a price", () => {
    expect(check("a@b.c,2024-02-29,Stapler,1000")).toEqual({
      row: 2, customer_email: "a@b.c", order_date: "2024-02-29", product: "Stapler", quantity: 1000, unit_price: null,
    });
    expect(check("a@b.c,2024-02-29,Stapler,1,12.50", `${HEAD},unit_price`)).toMatchObject({ unit_price: "12.50" });
    expect(check("a@b.c,2024-02-29,Stapler,1,", `${HEAD},unit_price`)).toMatchObject({ unit_price: null });
  });
  it.each([
    ["a@b.c,2025-02-30,Stapler,1", "bad_date"],
    ["a@b.c,30/01/2025,Stapler,1", "bad_date"],
    ["a@b.c,2999-01-01,Stapler,1", "bad_date"],
    ["a@b.c,2025-01-01,Stapler,0", "bad_quantity"],
    ["a@b.c,2025-01-01,Stapler,-1", "bad_quantity"],
    ["a@b.c,2025-01-01,Stapler,1.5", "bad_quantity"],
    ["a@b.c,2025-01-01,Stapler,1001", "bad_quantity"],
    ["a@b.c,2025-01-01,,1", "missing_value"],
    ["a@b.c,2025-01-01,Stapler", "wrong_columns"],
    ["a@b.c,2025-01-01,Stapler,1,9,9,9", "wrong_columns"],
    [`a@b.c,2025-01-01,${"x".repeat(500)},1`, "too_long"],
  ])("refuses %s", (line, problem) => expect(check(line)).toMatchObject({ row: 2, problem }));
  it("refuses a bad price", () => {
    for (const price of ["-1", "1.234", "free", "1e5", "NaN"]) {
      expect(check(`a@b.c,2025-01-01,Stapler,1,${price}`, `${HEAD},unit_price`), price).toMatchObject({ problem: "bad_price" });
    }
  });
});

describe("the messages", () => {
  it("50 rows each, and every message carries the tenant envelope", () => {
    const { columns, rows } = parseCsv(`${HEAD}\n${"a@b.c,2025-01-01,Stapler,1\n".repeat(120)}`);
    const messages = toMessages(envelope, crypto.randomUUID(), columns, rows);
    expect(messages.map((m) => m.rows.length)).toEqual([50, 50, 20]);
    for (const m of messages) expect(m.tenant).toEqual(envelope);
  });

  it("stay inside Cloudflare's size limits even with the widest text", () => {
    const wide = "漢".repeat(500); // 3 bytes a character, and each cell is cut
    const { columns, rows } = parseCsv(`${HEAD},unit_price\n${`${wide},${wide},${wide},${wide},${wide}\n`.repeat(39)}`);
    const full = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => ({ ...rows[0], row: i + 2 }));
    const messages = toMessages(envelope, crypto.randomUUID(), columns, full);
    const size = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
    for (const m of messages) {
      expect(size(m)).toBeLessThan(127_000);
      expect(importBody.safeParse(m).success).toBe(true);
    }
    const groups = sendGroups(messages);
    expect(groups.flat()).toEqual(messages);
    for (const g of groups) expect(size(g)).toBeLessThan(240_000);
    expect(ROWS_PER_MESSAGE).toBe(50);
  });
});
