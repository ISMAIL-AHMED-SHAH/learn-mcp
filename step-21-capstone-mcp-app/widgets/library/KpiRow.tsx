import type { ReactNode } from "react";

// before: the value it is compared with, already as text.
export type Kpi = { title: string; value: string; change?: number | null; before?: string; target?: { label: string; percent: number } | null; note?: ReactNode };

const percent = (n: number) => `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(Math.abs(n))}%`;

export function KpiRow({ items }: { items: Kpi[] }) {
  return (
    <dl className="kpis">
      {items.map((k) => (
        <div className="kpi" key={k.title}>
          <dt>{k.title}</dt>
          <dd className="value">{k.value}</dd>
          {k.change !== undefined && (
            <dd className="soft">
              <Change value={k.change} />
              {k.before && ` from ${k.before}`}
            </dd>
          )}
          {k.target && (
            <dd className="target">
              <progress aria-label={`${k.title}, target reached`} value={Math.min(k.target.percent, 100)} max={100} />
              <span className="soft">{percent(k.target.percent)} of {k.target.label}</span>
            </dd>
          )}
          {k.note && <dd className="soft">{k.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

// The arrow and the word say it too, so nobody has to see the colour.
function Change({ value }: { value: number | null }) {
  if (value === null) return <>Nothing to compare with</>;
  if (value === 0) return <>No change</>;
  return <b className={value > 0 ? "up" : "down"}>{value > 0 ? "▲ up" : "▼ down"} {percent(value)}</b>;
}
