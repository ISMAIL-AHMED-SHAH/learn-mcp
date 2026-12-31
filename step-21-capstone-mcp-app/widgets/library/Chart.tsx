import { useState } from "react";
import { compact, monthName } from "./format";

export type Bar = { label: string; value: number };
type Props = { rows: Bar[]; what: string; show: (value: number) => string };

// Round steps that cover the tallest bar: 0, 50, 100, 150 and not 0, 37, 74.
export function axisTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, ([1, 2, 5, 10].find((n) => n * power >= rough) ?? 10) * power);
  const ticks = [0];
  while (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

// Months, oldest first.
export function Columns({ rows, what, show }: Props) {
  const [active, setActive] = useState<number | null>(null);
  const ticks = axisTicks(Math.max(...rows.map((r) => r.value)));
  const top = ticks[ticks.length - 1];
  return (
    <div className="columns" role="group" aria-label={`${what} by month, oldest first`}>
      <div className="grid" aria-hidden="true">
        {ticks.map((t) => <div key={t} className="tick" style={{ bottom: `${(t / top) * 100}%` }}><span>{compact(t)}</span></div>)}
      </div>
      <div className="plot">
        {rows.map((r, i) => (
          <button
            key={r.label} type="button" className="slot" aria-label={`${monthName(r.label, "long")}: ${show(r.value)}`}
            onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
          >
            <span className="column" style={{ height: `${(r.value / top) * 100}%` }} />
            {active === i && <span className={`tip ${i < rows.length / 2 ? "from-left" : "from-right"}`} aria-hidden="true"><b>{show(r.value)}</b>{monthName(r.label, "long")}</span>}
          </button>
        ))}
      </div>
      <div className="months" aria-hidden="true">
        {rows.map((r, i) => <span key={r.label}>{monthName(r.label, "short")}{(i === 0 || r.label.endsWith("-01")) && <small>{r.label.slice(0, 4)}</small>}</span>)}
      </div>
    </div>
  );
}

// Names, the biggest first. The value stands beside each bar.
export function Ranking({ rows, show }: Omit<Props, "what">) {
  const top = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ol className="ranking">
      {rows.map((r, i) => (
        <li key={`${r.label}-${i}`}>
          <span className="name">{r.label}</span>
          <span className="track">
            <span className="bar" style={{ width: `calc((100% - 8.5em) * ${r.value / top})` }} />
            <span className="number">{show(r.value)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
