// Draws the blocks that the model chose, in its order. It works out nothing: every number came from the server.
import type { ReactNode } from "react";
import type { Block as BlockData, Dashboard as Data, DraftView } from "../../src/shapes";
import { Block } from "../library/Block";
import { Columns, Ranking, type Bar } from "../library/Chart";
import { DataTable } from "../library/DataTable";
import { dayName, money, monthName, whole } from "../library/format";
import { KpiRow } from "../library/KpiRow";
import { OrderRows, StockRows } from "../library/tables";
import type { ScreenProps } from "../shared/screen";
import "./dashboard.css";

export function Dashboard({ data }: ScreenProps<Data>) {
  return (
    <div>
      <div className="head">
        <h1>Stockroom</h1>
        <span className="soft">{dayName(data.today)}</span>
      </div>
      {data.blocks.map((b) => <Draw key={b.show} block={b} data={data} />)}
    </div>
  );
}

const units = (n: number) => `${whole(n)} units`;

function Draw({ block: b, data: { currency, period } }: { block: BlockData; data: Data }) {
  const days = `${dayName(period.from_date)} to ${dayName(period.to_date)}`;
  switch (b.show) {
    case "kpis":
      return (
        <Block title="Key figures">
          <KpiRow items={[
            { title: "Stock value", value: money(b.stock_value, currency), note: `${whole(b.products)} products` },
            { title: "Running low", value: whole(b.running_low), note: b.out_of_stock ? `${whole(b.out_of_stock)} of them out of stock` : "None is out of stock" },
            { title: "Open orders", value: money(b.open_orders_value, currency), note: `${whole(b.waiting_approval)} waiting for approval, ${whole(b.late_deliveries)} late` },
            { title: "Units sold", value: whole(b.units_sold), change: b.change_percent, before: b.change_percent === null ? undefined : whole(b.units_sold_before), note: days },
          ]} />
        </Block>
      );
    case "running_low":
      return (
        <Block title="Running low" note={b.matching_products > b.rows.length ? `The ${b.rows.length} most urgent of ${whole(b.matching_products)}` : undefined}>
          {b.rows.length ? <StockRows rows={b.rows} currency={currency} brief /> : <p className="note">Nothing is running low.</p>}
        </Block>
      );
    case "sold_by_month":
      return (
        <ChartBlock title="Units sold by month" name="Month" rows={b.rows} show={units} nameOf={(l) => monthName(l, "long")}>
          <Columns rows={b.rows} what="Units sold" show={units} />
        </ChartBlock>
      );
    case "top_products":
      return <ChartBlock title="Most sold products" name="Product" note={days} rows={b.rows} show={units}><Ranking rows={b.rows} show={units} /></ChartBlock>;
    case "value_by_supplier":
      return (
        <ChartBlock title="Stock value by supplier" name="Supplier" note="At today's cost" rows={b.rows} show={(n) => money(n, currency)}>
          <Ranking rows={b.rows} show={(n) => money(n, currency)} />
        </ChartBlock>
      );
    case "open_orders":
      return (
        <Block title="Open orders" note={b.matching_orders > b.rows.length ? `${b.rows.length} of ${whole(b.matching_orders)}` : undefined}>
          {b.rows.length ? <OrderRows rows={b.rows} currency={currency} /> : <p className="note">No order is open.</p>}
        </Block>
      );
    case "urgent_buying":
      if (!b.purchases) return <Block title="Urgent buying" note={days}><p className="note">Nothing was bought in the market.</p></Block>;
      return (
        <Block title="Urgent buying" note={days}>
          <KpiRow items={[
            { title: b.paid_more < 0 ? "Paid less than usual" : "Paid more than usual", value: money(Math.abs(b.paid_more), currency), note: `${money(b.paid_more_before, currency)} in the days before` },
            { title: "Paid in the market", value: money(b.paid, currency), note: `${whole(b.purchases)} purchase${b.purchases === 1 ? "" : "s"}${b.not_compared ? `, ${whole(b.not_compared)} without a usual cost` : ""}` },
          ]} />
          <Ranking rows={b.rows} show={(n) => money(n, currency)} />
        </Block>
      );
    case "draft":
      return <Draft draft={b.draft} />;
    default:
      return null; // a block from a newer server. The reply in the chat has its data
  }
}

// Every chart has its table, for people who cannot use the picture and for the exact numbers.
function ChartBlock({ title, name, rows, note, show, nameOf = (l) => l, children }: {
  title: string; name: string; rows: Bar[]; note?: string; show: (n: number) => string; nameOf?: (label: string) => string; children: ReactNode;
}) {
  if (rows.every((r) => r.value === 0)) return <Block title={title}><p className="note">Nothing to show for these days.</p></Block>;
  return (
    <Block title={title} note={note}>
      {children}
      <details className="behind">
        <summary>Show as a table</summary>
        <DataTable rows={rows} keyOf={(r, i) => `${r.label}-${i}`} columns={[{ title: name, cell: (r) => nameOf(r.label) }, { title: "Value", number: true, cell: (r) => show(r.value) }]} />
      </details>
    </Block>
  );
}

function Draft({ draft: d }: { draft: DraftView }) {
  if (!d.has_draft) return <Block title="Your draft order"><p className="note">You have no draft order.</p></Block>;
  return (
    <Block title="Your draft order" note="Not saved as an order yet">
      <p>{d.supplier ?? "No supplier yet"}</p>
      <DataTable
        rows={d.items} keyOf={(i) => i.sku}
        columns={[
          { title: "Product", cell: (i) => i.product }, { title: "Quantity", number: true, cell: (i) => whole(i.quantity) },
          { title: "Cost", number: true, cell: (i) => (i.unit_cost === null ? "no cost" : money(i.unit_cost, d.currency)) },
        ]}
      />
      <p className="line-end">Total <b>{money(d.total, d.currency)}</b></p>
      {[...d.problems, ...d.warnings].map((p) => <p key={p} className="problem">{p}</p>)}
    </Block>
  );
}
