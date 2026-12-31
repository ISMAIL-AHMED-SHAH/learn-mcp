// The two tables that more than one screen shows.
import type { OrderRow, StockRow } from "../../src/shapes";
import { OrderBadge, StockBadge } from "./Badge";
import { DataTable } from "./DataTable";
import { dayName, money, whole } from "./format";

export function StockRows({ rows, currency, busy, brief }: { rows: StockRow[]; currency: string; busy?: boolean; brief?: boolean }) {
  return (
    <DataTable
      rows={rows} keyOf={(p) => p.sku} busy={busy}
      columns={[
        { title: "Product", cell: (p) => <>{p.product}<small className="under">{p.sku}</small></> },
        { title: "In stock", number: true, cell: (p) => <><b>{whole(p.in_stock)}</b><small className="under">{p.unit}</small></> },
        { title: "State", cell: (p) => <StockBadge status={p.status} /> },
        { title: "Reorder at", number: true, className: "wide", cell: (p) => whole(p.reorder_point) },
        { title: "On order", number: true, cell: (p) => (p.on_order ? whole(p.on_order) : "–") },
        ...(brief ? [] : [{ title: "Value", number: true, className: "wide", cell: (p: StockRow) => money(p.value, currency) }]),
        { title: "Supplier", className: "wide", cell: (p) => p.supplier ?? "none" },
      ]}
    />
  );
}

export function OrderRows({ rows, currency }: { rows: OrderRow[]; currency: string }) {
  return (
    <DataTable
      rows={rows} keyOf={(o) => o.order_no}
      columns={[
        { title: "Order", cell: (o) => `#${o.order_no}` },
        { title: "Supplier", cell: (o) => o.supplier },
        { title: "State", cell: (o) => <OrderBadge status={o.status} late={o.late} /> },
        { title: "Expected", className: "wide", cell: (o) => (o.expected_date ? dayName(o.expected_date) : "not sent yet") },
        { title: "Total", number: true, cell: (o) => money(o.total, currency) },
      ]}
    />
  );
}
