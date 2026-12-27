import { useState } from "react";
import type { SalesSummary } from "../../src/shapes";
import { axisTicks, monthBars, type Bar } from "../shared/chart-data";
import { money, whole, type ScreenProps } from "../shared/screen";
import "./sales-chart.css";

const MEASURES = ["revenue", "orders", "units"] as const;
type Measure = (typeof MEASURES)[number];
const NAMES: Record<Measure, string> = { revenue: "Revenue", orders: "Orders", units: "Units" };

const monthName = (label: string, style: "short" | "long") =>
  new Intl.DateTimeFormat(undefined, {
    month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC",
  }).format(new Date(`${label}-01T00:00:00Z`));
const short = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact" }).format(n);

export function SalesChart({ data }: ScreenProps<SalesSummary>) {
  const [measure, setMeasure] = useState<Measure>("revenue");
  const [asTable, setAsTable] = useState(false);
  const byMonth = data.group_by === "month";
  const show = (m: Measure, n: number) => (m === "revenue" ? money(n, data.currency) : whole(n));

  if (data.rows.length === 0) return <p className="note">No sales in this period.</p>;
  // A ranking follows the measure on screen; months stay in time order.
  const bars = byMonth ? monthBars(data.rows) : [...data.rows].sort((a, b) => b[measure] - a[measure]);
  const nameOf = (b: Bar) => (byMonth ? monthName(b.label, "long") : b.label);

  return (
    <>
      <div className="head">
        <h1>{NAMES[measure]} by {data.group_by}</h1>
        <div className="controls">
          <label>
            Measure{" "}
            <select value={measure} onChange={(e) => setMeasure(e.target.value as Measure)}>
              {MEASURES.map((m) => <option key={m} value={m}>{NAMES[m]}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => setAsTable(!asTable)}>{asTable ? "Show chart" : "Show table"}</button>
        </div>
      </div>
      {asTable ? (
        <Table bars={bars} nameOf={nameOf} show={show} group={data.group_by} />
      ) : byMonth ? (
        <Columns bars={bars} measure={measure} show={show} />
      ) : (
        <Ranking bars={bars} measure={measure} show={show} />
      )}
      <p className="soft total">
        Whole period: {show("revenue", data.totals.revenue)} from {whole(data.totals.orders)} orders, {whole(data.totals.units)} units.
        {data.truncated && ` Only ${byMonth ? `the latest ${data.rows.length} months with sales` : `the top ${data.rows.length} by revenue`} are shown.`}
      </p>
    </>
  );
}

type Show = (m: Measure, n: number) => string;
type PlotProps = { bars: Bar[]; measure: Measure; show: Show };

function Columns({ bars, measure, show }: PlotProps) {
  const [active, setActive] = useState<number | null>(null);
  const ticks = axisTicks(Math.max(...bars.map((b) => b[measure])));
  const top = ticks[ticks.length - 1];
  const every = Math.ceil(bars.length / 12); // a label for each month, or every second one
  return (
    <div className="columns" role="group" aria-label="Columns, oldest month first">
      <div className="grid" aria-hidden="true">
        {ticks.map((t) => <div key={t} className="tick" style={{ bottom: `${(t / top) * 100}%` }}><span>{short(t)}</span></div>)}
      </div>
      <div className="plot">
        {bars.map((b, i) => (
          <button
            key={b.label}
            type="button"
            className="slot"
            aria-label={`${monthName(b.label, "long")}: ${show(measure, b[measure])}`}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          >
            <span className="column" style={{ height: `${(b[measure] / top) * 100}%` }} />
            {active === i && (
              <span className={`tip ${i < bars.length / 2 ? "from-left" : "from-right"}`} aria-hidden="true">
                <b>{show(measure, b[measure])}</b>
                {monthName(b.label, "long")}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="months" aria-hidden="true">
        {bars.map((b, i) => (
          <span key={b.label}>
            {i % every === 0 && monthName(b.label, "short")}
            {(i === 0 || (b.label.endsWith("-01") && i > 1)) && <small>{b.label.slice(0, 4)}</small>}
          </span>
        ))}
      </div>
    </div>
  );
}

function Ranking({ bars, measure, show }: PlotProps) {
  const top = Math.max(...bars.map((b) => b[measure]), 1);
  return (
    <ol className="ranking">
      {bars.map((b, i) => (
        <li key={`${b.label}-${i}`} title={`${b.label}: ${show("revenue", b.revenue)}, ${whole(b.orders)} orders, ${whole(b.units)} units`}>
          <span className="name">{b.label}</span>
          <span className="track">
            <span className="bar" style={{ width: `calc((100% - 7.5em) * ${b[measure] / top})` }} />
            <span className="number">{show(measure, b[measure])}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Table({ bars, nameOf, show, group }: { bars: Bar[]; nameOf: (b: Bar) => string; show: Show; group: string }) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{group[0].toUpperCase() + group.slice(1)}</th>
            {MEASURES.map((m) => <th key={m} scope="col" className="number">{NAMES[m]}</th>)}
          </tr>
        </thead>
        <tbody>
          {bars.map((b, i) => (
            <tr key={`${b.label}-${i}`}>
              <td>{nameOf(b)}</td>
              {MEASURES.map((m) => <td key={m} className="number">{show(m, b[m])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
