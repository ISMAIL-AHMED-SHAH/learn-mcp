import type { ReactNode } from "react";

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
