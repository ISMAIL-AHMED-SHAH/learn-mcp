// Draws the blocks that the model chose, in its order. The buttons ask the server for the period beside this one.
import { useState, type ReactNode } from "react";
import type { Block as BlockData, Dashboard as Data, RankingName } from "../../src/shapes";
import { Block } from "../library/Block";
import { Columns, Ranking } from "../library/Chart";
import { DataTable, LinesTable } from "../library/DataTable";
import { dayName, money, monthName, whole, type Line } from "../library/format";
import { KpiRow } from "../library/KpiRow";
import { Progress, REPORT_STATES, Totals } from "../library/Report";
import { textOf, type ScreenProps } from "../shared/screen";
import "./dashboard.css";

type Of<Name extends BlockData["show"]> = Extract<BlockData, { show: Name }>;
type Period = NonNullable<Data["period"]>;

export function Dashboard({ app, data: first }: ScreenProps<Data>) {
  const [data, setData] = useState(first);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const { period, currency } = data;

  async function move(to: Period["earlier"]) {
    setBusy(true);
    setProblem("");
    try {
      // The host calls the server as the signed-in user. The same blocks, other days.
      const result = await app.callServerTool({ name: "show_dashboard", arguments: { blocks: data.blocks.map((b) => b.show), ...to } });
      if (result.isError || !result.structuredContent) return setProblem(textOf(result) || "That period did not load.");
      setData(result.structuredContent as Data);
      // The model does not see the screen. Without this, "why did it drop?" would be answered for the old period.
      // Not every app supports it, and the screen is right either way.
      const text = `The user changed the period in the dashboard. It now shows this, and no longer the period from before:\n${textOf(result)}`;
      app.updateModelContext({ content: [{ type: "text", text }] }).catch(() => {});
    } catch {
      setProblem("That period did not load. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div aria-busy={busy}>
      {period && (
        <div className="head">
          <div role="status">
            <h1>{period.name}</h1>
            <p className="soft">{dayName(period.from_date)} to {dayName(period.to_date)}</p>
          </div>
          <nav className="controls" aria-label="Period">
            <button type="button" disabled={busy} onClick={() => move(period.earlier)}>← Earlier</button>
            <button type="button" disabled={busy || !period.later} onClick={() => period.later && move(period.later)}>Later →</button>
          </nav>
        </div>
      )}
      {problem && <p role="alert" className="problem">{problem}</p>}
      {data.blocks.map((b) => <Draw key={b.show} block={b} period={period} currency={currency} />)}
    </div>
  );
}

const RANKING_TITLES: Record<RankingName, [title: string, name: string]> = {
  ranking_by_product: ["Top products", "Product"],
  ranking_by_customer: ["Top customers", "Customer"],
  ranking_by_city: ["Sales by city", "City"],
  ranking_by_category: ["Sales by category", "Category"],
};

function Draw({ block, period, currency }: { block: BlockData; period: Data["period"]; currency: string }) {
  switch (block.show) {
    case "kpis":
      return <Kpis block={block} period={period} currency={currency} />;
    case "trend":
      return <Trend block={block} currency={currency} />;
    case "orders":
      return <Orders block={block} currency={currency} />;
    case "draft":
      return <Draft draft={block.draft} currency={currency} />;
    case "import":
      return <Import status={block.import} />;
    case "report":
      return <YearlyReport report={block.report} currency={currency} />;
    default: {
      // A block that this screen does not know, from a newer server: skip it. The reply in the chat has its data.
      const titles = RANKING_TITLES[block.show];
      if (!titles) return null;
      const [title, name] = titles;
      return (
        <ChartBlock title={title} name={name} rows={block.rows} currency={currency} note={block.more ? `The first ${block.rows.length}, by revenue` : "By revenue"}>
          <Ranking rows={block.rows} currency={currency} />
        </ChartBlock>
      );
    }
  }
}

// Every chart has its table, for people who cannot use the picture and for the exact numbers.
function ChartBlock({ title, name, rows, currency, note, nameOf, children }: {
  title: string; name: string; rows: Line[]; currency: string; note?: string; nameOf?: (row: Line) => string; children: ReactNode;
}) {
  const empty = rows.every((r) => r.orders === 0);
  return (
    <Block title={title} note={empty ? undefined : note}>
      {empty ? <p className="note">No sales in this period.</p> : (
        <>
          {children}
          <details className="behind">
            <summary>Show as a table</summary>
            <LinesTable title={name} rows={rows} currency={currency} nameOf={nameOf} />
          </details>
        </>
      )}
    </Block>
  );
}

function Kpis({ block, period, currency }: { block: Of<"kpis">; period: Data["period"]; currency: string }) {
  const { revenue, orders, units, average_order: average, revenue_target, order_target, month_estimate } = block;
  const cash = (n: number | null) => (n === null ? "none" : money(n, currency));
  const count = (n: number | null) => whole(n ?? 0);
  const compared = period?.compared_with;
  return (
    <Block title="Key figures" note={compared && `Compared with ${dayName(compared.from_date)} to ${dayName(compared.to_date)}`}>
      <KpiRow items={[
        {
          title: "Revenue", value: cash(revenue.value), change: revenue.change_percent, before: revenue.change_percent === null ? undefined : cash(revenue.before),
          target: revenue_target && { label: `${cash(revenue_target.value)} target`, percent: revenue_target.reached_percent },
          note: month_estimate !== null && `Estimate for the whole month: ${cash(month_estimate)}, if sales go on like this`,
        },
        {
          title: "Orders", value: count(orders.value), change: orders.change_percent, before: orders.change_percent === null ? undefined : count(orders.before),
          target: order_target && { label: `${count(order_target.value)} target`, percent: order_target.reached_percent },
        },
        { title: "Units", value: count(units.value), change: units.change_percent, before: units.change_percent === null ? undefined : count(units.before) },
        { title: "Average order", value: cash(average.value), change: average.change_percent, before: average.change_percent === null ? undefined : cash(average.before) },
      ]} />
    </Block>
  );
}

function Trend({ block, currency }: { block: Of<"trend">; currency: string }) {
  const before = new Set(block.months.filter((m) => !m.in_period).map((m) => m.label));
  return (
    <ChartBlock
      title="Revenue by month" name="Month" rows={block.months} currency={currency} nameOf={(r) => monthName(r.label, "long")}
      note={before.size > 0 ? "Lighter: the months before this period" : undefined}
    >
      <Columns rows={block.months} currency={currency} quiet={(r) => before.has(r.label)} />
    </ChartBlock>
  );
}

function Orders({ block, currency }: { block: Of<"orders">; currency: string }) {
  if (block.rows.length === 0) return <Block title="Latest orders"><p className="note">No orders in this period.</p></Block>;
  return (
    <Block title="Latest orders" note={`${whole(block.rows.length)} of ${whole(block.matching_orders)}`}>
      <DataTable
        rows={block.rows} keyOf={(o) => o.order_id}
        columns={[
          { title: "Order", cell: (o) => `#${o.order_id}` },
          { title: "Date", cell: (o) => dayName(o.order_date) },
          { title: "Customer", cell: (o) => o.customer },
          { title: "Total", number: true, cell: (o) => money(o.total, currency) },
        ]}
      />
    </Block>
  );
}

function Draft({ draft, currency }: { draft: Of<"draft">["draft"]; currency: string }) {
  if (!draft.has_draft) return <Block title="Your draft order"><p className="note">You have no draft order.</p></Block>;
  return (
    <Block title="Your draft order" note="Not saved as an order yet">
      <p>{draft.customer ?? draft.customer_email ?? "No customer yet"}</p>
      {draft.items.length > 0 && (
        <DataTable
          rows={draft.items} keyOf={(i) => i.product}
          columns={[
            { title: "Product", cell: (i) => i.product },
            { title: "Quantity", number: true, cell: (i) => whole(i.quantity) },
            { title: "Price", number: true, cell: (i) => (i.unit_price === null ? "no price" : money(i.unit_price, currency)) },
          ]}
        />
      )}
      <p className="line-end">Total <b>{money(draft.total, currency)}</b></p>
      {draft.problems.map((p) => <p key={p} className="problem">{p}</p>)}
      {draft.problems.length === 0 && <p className="soft">Ready. Say in the chat that you want to submit it.</p>}
    </Block>
  );
}

const IMPORT_STATES = { running: "Running", finished: "Finished", refused: "Refused", stalled: "Stopped" } as const;

function Import({ status }: { status: Of<"import">["import"] }) {
  if (!status) return <Block title="Your latest import"><p className="note">You have not imported any orders.</p></Block>;
  const bad = status.state === "refused" || status.state === "stalled";
  return (
    <Block title="Your latest import" note={<span className={`state ${bad ? "failed" : ""}`}>{IMPORT_STATES[status.state]}</span>}>
      <Progress done={status.rows_done} total={status.rows_total} what="rows imported" />
      {status.rows_failed > 0 && <p className="problem">{whole(status.rows_failed)} rows failed. Ask in the chat for the reasons.</p>}
      {status.stopped_because && <p className="problem">{status.stopped_because}</p>}
    </Block>
  );
}

function YearlyReport({ report, currency }: { report: Of<"report">["report"]; currency: string }) {
  if (!report) return <Block title="Yearly report"><p className="note">There is no report yet.</p></Block>;
  const moving = report.state === "running" || report.state === "confirming";
  return (
    <Block title={`Sales report ${report.year ?? `${report.from_date} to ${report.to_date}`}`} note={<span className={`state ${report.state}`}>{REPORT_STATES[report.state]}</span>}>
      {moving && <Progress done={report.orders_read} total={report.orders_total} what="orders read" />}
      {report.totals && <Totals totals={report.totals} currency={currency} />}
      {report.stopped_because && <p className="problem">{report.stopped_because}</p>}
    </Block>
  );
}
