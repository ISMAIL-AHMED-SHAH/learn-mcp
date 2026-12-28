import type { ReportStatus } from "../../src/shapes";
import { LinesTable } from "./DataTable";
import { money, whole, type Line } from "./format";
import { KpiRow } from "./KpiRow";

export const REPORT_STATES: Record<ReportStatus["state"], string> = {
  running: "Being built",
  confirming: "Waiting for your answer",
  waiting: "Ready, waiting for approval",
  published: "Published",
  refused: "Refused",
  expired: "Expired",
  failed: "Failed",
  cancelled: "Cancelled",
};

// total null: not counted yet.
export function Progress({ done, total, what }: { done: number; total: number | null; what: string }) {
  return (
    <div className="progress">
      <progress aria-label={what} value={done} max={Math.max(total ?? 1, 1)} />
      <p className="soft">{total === null ? "Starting…" : `${whole(done)} of ${whole(total)} ${what}`}</p>
    </div>
  );
}

export function Totals({ totals, currency }: { totals: { orders: number; units: number; revenue: number }; currency: string }) {
  return (
    <KpiRow items={[
      { title: "Revenue", value: money(totals.revenue, currency) },
      { title: "Orders", value: whole(totals.orders) },
      { title: "Units", value: whole(totals.units) },
    ]} />
  );
}

export function Report({ report, currency }: { report: NonNullable<ReportStatus["report"]>; currency: string }) {
  return (
    <>
      <Totals totals={report.totals} currency={currency} />
      <Lines title="By month" lines={report.by_month} total={report.by_month.length} currency={currency} open />
      <Lines title="Top products" lines={report.top_products} total={report.products_total} currency={currency} />
      <Lines title="Top customers" lines={report.top_customers} total={report.customers_total} currency={currency} />
    </>
  );
}

function Lines({ title, lines, total, currency, open }: { title: string; lines: Line[]; total: number; currency: string; open?: boolean }) {
  return (
    <details open={open}>
      <summary>{title}{lines.length < total && <span className="soft"> ({lines.length} of {whole(total)})</span>}</summary>
      <LinesTable title="Name" rows={lines} currency={currency} />
    </details>
  );
}
