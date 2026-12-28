import { useState } from "react";
import { axisTicks } from "./chart-data";
import { compact, MEASURE_NAMES, monthName, show, whole, type Line, type Measure } from "./format";

export type ChartProps = { rows: Line[]; measure?: Measure; currency: string };

// Months, oldest first. A month for which `quiet` is true is drawn lighter: it is there for comparison only.
export function Columns({ rows, measure = "revenue", currency, quiet }: ChartProps & { quiet?: (row: Line) => boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const ticks = axisTicks(Math.max(...rows.map((r) => r[measure])));
  const top = ticks[ticks.length - 1];
  const every = Math.ceil(rows.length / 12); // a label for each month, or every second one
  const tell = (r: Line) => `${monthName(r.label, "long")}${quiet?.(r) ? ", before this period" : ""}`;
  return (
    <div className="columns" role="group" aria-label={`${MEASURE_NAMES[measure]} by month, oldest first`}>
      <div className="grid" aria-hidden="true">
        {ticks.map((t) => <div key={t} className="tick" style={{ bottom: `${(t / top) * 100}%` }}><span>{compact(t)}</span></div>)}
      </div>
      <div className="plot">
        {rows.map((r, i) => (
          <button
            key={r.label} type="button" className="slot" aria-label={`${tell(r)}: ${show(measure, r[measure], currency)}`}
            onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
          >
            <span className={`column ${quiet?.(r) ? "quiet" : ""}`} style={{ height: `${(r[measure] / top) * 100}%` }} />
            {active === i && (
              <span className={`tip ${i < rows.length / 2 ? "from-left" : "from-right"}`} aria-hidden="true">
                <b>{show(measure, r[measure], currency)}</b>
                {tell(r)}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className={`months ${rows.length > 6 ? "many" : ""}`} aria-hidden="true">
        {rows.map((r, i) => (
          <span key={r.label}>
            {i % every === 0 && monthName(r.label, "short")}
            {(i === 0 || (r.label.endsWith("-01") && i > 1)) && <small>{r.label.slice(0, 4)}</small>}
          </span>
        ))}
      </div>
    </div>
  );
}

// Names, the biggest first. The value stands beside each bar.
export function Ranking({ rows, measure = "revenue", currency }: ChartProps) {
  const top = Math.max(...rows.map((r) => r[measure]), 1);
  return (
    <ol className="ranking">
      {rows.map((r, i) => (
        <li key={`${r.label}-${i}`} title={`${r.label}: ${show("revenue", r.revenue, currency)}, ${whole(r.orders)} orders, ${whole(r.units)} units`}>
          <span className="name">{r.label}</span>
          <span className="track">
            <span className="bar" style={{ width: `calc((100% - 7.5em) * ${r[measure] / top})` }} />
            <span className="number">{show(measure, r[measure], currency)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
