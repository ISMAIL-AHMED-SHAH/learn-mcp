import type { ReactNode } from "react";
import { MEASURE_NAMES, MEASURES, show, type Line } from "./format";

export type Column<Row> = { title: string; number?: boolean; className?: string; cell: (row: Row) => ReactNode };
type Props<Row> = { columns: Column<Row>[]; rows: Row[]; keyOf: (row: Row, index: number) => string | number; busy?: boolean; className?: string };

export function DataTable<Row>({ columns, rows, keyOf, busy, className }: Props<Row>) {
  const style = (c: Column<Row>) => [c.number && "number", c.className].filter(Boolean).join(" ") || undefined;
  return (
    <div className="scroll">
      <table className={className} aria-busy={busy}>
        <thead><tr>{columns.map((c) => <th key={c.title} scope="col" className={style(c)}>{c.title}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, i) => <tr key={keyOf(row, i)}>{columns.map((c) => <td key={c.title} className={style(c)}>{c.cell(row)}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

// The table behind a chart: the same rows, with every measure.
export function LinesTable({ title, rows, currency, nameOf = (r) => r.label }: { title: string; rows: Line[]; currency: string; nameOf?: (row: Line) => string }) {
  return (
    <DataTable
      rows={rows} keyOf={(r, i) => `${r.label}-${i}`}
      columns={[{ title, cell: nameOf }, ...MEASURES.map((m) => ({ title: MEASURE_NAMES[m], number: true, cell: (r: Line) => show(m, r[m], currency) }))]}
    />
  );
}
