import { useState } from "react";
import type { SalesSummary } from "../../src/shapes";
import { Columns, Ranking } from "../library/Chart";
import { monthBars } from "../library/chart-data";
import { LinesTable } from "../library/DataTable";
import { MEASURE_NAMES, MEASURES, monthName, show, whole, type Line, type Measure } from "../library/format";
import type { ScreenProps } from "../shared/screen";
import "../library/library.css";
import "./sales-chart.css";

export function SalesChart({ data }: ScreenProps<SalesSummary>) {
  const [measure, setMeasure] = useState<Measure>("revenue");
  const [asTable, setAsTable] = useState(false);
  const { currency, group_by: group, totals } = data;
  const byMonth = group === "month";

  if (data.rows.length === 0) return <p className="note">No sales in this period.</p>;
  // A ranking follows the measure on screen; months stay in time order.
  const rows = byMonth ? monthBars(data.rows) : [...data.rows].sort((a, b) => b[measure] - a[measure]);
  const nameOf = (r: Line) => (byMonth ? monthName(r.label, "long") : r.label);

  return (
    <>
      <div className="head">
        <h1>{MEASURE_NAMES[measure]} by {group}</h1>
        <div className="controls">
          <label>
            Measure{" "}
            <select value={measure} onChange={(e) => setMeasure(e.target.value as Measure)}>
              {MEASURES.map((m) => <option key={m} value={m}>{MEASURE_NAMES[m]}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => setAsTable(!asTable)}>{asTable ? "Show chart" : "Show table"}</button>
        </div>
      </div>
      {asTable ? (
        <LinesTable title={group[0].toUpperCase() + group.slice(1)} rows={rows} currency={currency} nameOf={nameOf} />
      ) : byMonth ? (
        <Columns rows={rows} measure={measure} currency={currency} />
      ) : (
        <Ranking rows={rows} measure={measure} currency={currency} />
      )}
      <p className="soft total">
        Whole period: {show("revenue", totals.revenue, currency)} from {whole(totals.orders)} orders, {whole(totals.units)} units.
        {data.truncated && ` Only ${byMonth ? `the latest ${data.rows.length} months with sales` : `the top ${data.rows.length} by revenue`} are shown.`}
      </p>
    </>
  );
}
