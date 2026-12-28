// Turns CSV text into rows, and checks one row. No database here: whether a customer or product exists
// is decided by the consumer, in src/imports.ts.
import { z } from "zod";
import { ToolError } from "./db";
import { hasHidden } from "./text";

export const REQUIRED_COLUMNS = ["customer_email", "order_date", "product", "quantity"] as const;
export const COLUMNS = [...REQUIRED_COLUMNS, "unit_price"] as const;
export type Column = (typeof COLUMNS)[number];

export const MAX_CSV_CHARS = 100_000;
export const MAX_IMPORT_ROWS = 1000;
export const MAX_CELL = 120;

// row is the line's number in a spreadsheet: the header is row 1, so data starts at row 2.
export type RawRow = { row: number; cells: string[] };

// Commas inside "quotes", doubled quotes ("") and both kinds of line ending.
function records(text: string): string[][] {
  const out: string[][] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    cells.push(cell.trim());
    cell = "";
  };
  const endRecord = () => {
    endCell();
    out.push(cells);
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (c === ",") endCell();
    else if (c === "\n") endRecord();
    else if (c !== "\r") cell += c;
  }
  if (quoted) throw new ToolError('A quote (") is opened in the CSV and never closed. Nothing was imported. Fix the file and try again.');
  endRecord();
  return out;
}

// Problems with the FILE stop the import before it starts. Problems with one ROW never do.
export function parseCsv(csv: string): { columns: Column[]; rows: RawRow[] } {
  const text = csv.replace(/^\uFEFF/, "");
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) {
    throw new ToolError("The CSV contains control characters, so it is probably not plain text. Nothing was imported.");
  }
  const [header, ...data] = records(text);
  const columns = header.map((name) => name.toLowerCase());
  const wrong = columns.filter((name) => !(COLUMNS as readonly string[]).includes(name));
  const missing = REQUIRED_COLUMNS.filter((name) => !columns.includes(name));
  if (wrong.length || missing.length || new Set(columns).size !== columns.length) {
    throw new ToolError(
      "The first line of the CSV must name the columns, separated by commas: customer_email,order_date,product,quantity and, " +
        "if wanted, unit_price, each once, in any order." +
        (missing.length ? ` Missing: ${missing.join(", ")}.` : "") +
        (wrong.length ? ` Not allowed: ${wrong.slice(0, 5).map((w) => JSON.stringify(w.slice(0, 40))).join(", ")}.` : "") +
        " Nothing was imported.",
    );
  }
  const rows = data
    .map((cells, i) => ({
      row: i + 2,
      // Cut to one more than allowed, so checkRow still sees that it was too much, but a message stays small.
      cells: cells.slice(0, columns.length + 1).map((c) => c.slice(0, MAX_CELL + 1)),
    }))
    .filter(({ cells }) => cells.some((c) => c !== "")); // an empty line is not an order
  if (rows.length === 0) throw new ToolError("The CSV has a header but no rows. Nothing was imported.");
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ToolError(`The CSV has ${rows.length} rows, and one import takes at most ${MAX_IMPORT_ROWS}. Nothing was imported. Split the file.`);
  }
  return { columns: columns as Column[], rows };
}

export type ImportRow = {
  row: number;
  customer_email: string;
  order_date: string;
  product: string;
  quantity: number;
  unit_price: string | null; // as text: Postgres makes the exact number
};
export type RowProblem = { row: number; problem: string; reason: string };

const isDate = (text: string) => z.iso.date().safeParse(text).success;
const quote = (text: string) => JSON.stringify(text);

export function checkRow(columns: Column[], { row, cells }: RawRow): ImportRow | RowProblem {
  const no = (problem: string, reason: string): RowProblem => ({ row, problem, reason });
  if (cells.length !== columns.length) {
    return no("wrong_columns", `This row does not have ${columns.length} values, like the header. A value with a comma in it needs "quotes".`);
  }
  const value = Object.fromEntries(columns.map((c, i) => [c, cells[i]])) as Partial<Record<Column, string>>;
  for (const column of columns) {
    if (value[column]!.length > MAX_CELL) return no("too_long", `${column} is longer than ${MAX_CELL} characters.`);
    // A name like this could never match a customer or product, but its reason would be shown to a model.
    if (hasHidden(value[column]!)) return no("hidden_characters", `${column} contains line breaks or characters that cannot be seen.`);
  }
  for (const column of REQUIRED_COLUMNS) if (!value[column]) return no("missing_value", `${column} is empty.`);
  const { customer_email, order_date, product, quantity, unit_price } = value as Record<Column, string>;
  if (!isDate(order_date)) return no("bad_date", `order_date ${quote(order_date)} is not a real date written as YYYY-MM-DD.`);
  // One day of slack, because it may already be tomorrow where the company is.
  if (order_date > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) || order_date < "1970-01-01") {
    return no("bad_date", `order_date ${quote(order_date)} is in the future or before 1970.`);
  }
  if (!/^\d{1,4}$/.test(quantity) || Number(quantity) < 1 || Number(quantity) > 1000) {
    return no("bad_quantity", `quantity ${quote(quantity)} is not a whole number from 1 to 1000.`);
  }
  if (unit_price && !/^\d{1,8}(\.\d{1,2})?$/.test(unit_price)) {
    return no("bad_price", `unit_price ${quote(unit_price)} is not a price like 1250 or 1250.50.`);
  }
  return { row, customer_email, order_date, product, quantity: Number(quantity), unit_price: unit_price || null };
}
