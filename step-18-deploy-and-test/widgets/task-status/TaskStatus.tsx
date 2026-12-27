import { useEffect, useState } from "react";
import type { ReportStatus } from "../../src/shapes";
import { money, textOf, whole, type ScreenProps } from "../shared/screen";
import "./task-status.css";

const POLL_MS = 3000;
const MAX_CHECKS = 200; // about 10 minutes, then the user can press the button

const HEADS: Record<ReportStatus["state"], string> = {
  running: "Being built",
  confirming: "Waiting for your answer",
  waiting: "Ready, waiting for approval",
  published: "Published",
  refused: "Refused",
  expired: "Expired",
  failed: "Failed",
  cancelled: "Cancelled",
};
// Only these two change by themselves soon. An approval can take days, so nothing asks for that all the time.
const isMoving = (s: ReportStatus) => s.state === "running" || s.state === "confirming";

export function TaskStatus({ app, data }: ScreenProps<ReportStatus>) {
  const [status, setStatus] = useState(data);
  const [problem, setProblem] = useState("");
  const [checks, setChecks] = useState(0);
  const following = isMoving(status) && checks < MAX_CHECKS && !problem;

  async function check() {
    try {
      const result = await app.callServerTool({ name: "get_report_status", arguments: { report_id: data.report_id } });
      if (result.isError || !result.structuredContent) return setProblem(textOf(result) || "The status could not be read.");
      setProblem("");
      setStatus(result.structuredContent as ReportStatus);
    } catch {
      setProblem("The status could not be read.");
    }
  }

  // One check, then the next timer: a slow answer never makes two checks overlap.
  useEffect(() => {
    if (!following) return;
    const timer = setTimeout(() => void check().then(() => setChecks((n) => n + 1)), POLL_MS);
    return () => clearTimeout(timer);
  }, [following, checks]);

  return (
    <>
      <div className="head">
        <h1>Sales report {status.year ?? `${status.from_date} to ${status.to_date}`}</h1>
        <span className={`state ${status.state}`} role="status">{HEADS[status.state]}</span>
      </div>
      {isMoving(status) && <Progress status={status} />}
      {status.state === "confirming" && (
        <p className="soft">This report covers more than a year. Answer the question in the chat to start it.</p>
      )}
      {status.state === "waiting" && <p className="soft">Not published yet. An admin can approve it in the chat.</p>}
      {status.stopped_because && <p className="problem">{status.stopped_because}</p>}
      {problem && <p role="alert" className="problem">{problem}</p>}
      {!following && !status.finished && (
        <button type="button" onClick={() => { setChecks(0); void check(); }}>Check again</button>
      )}
      {status.report && <Report report={status.report} currency={status.currency} />}
    </>
  );
}

function Progress({ status }: { status: ReportStatus }) {
  const { orders_read: read, orders_total: total } = status;
  return (
    <div className="progress">
      <progress aria-label="Orders read" value={read} max={Math.max(total ?? 1, 1)} />
      <p className="soft">{total === null ? "Starting…" : `${whole(read)} of ${whole(total)} orders read`}</p>
    </div>
  );
}

function Report({ report, currency }: { report: NonNullable<ReportStatus["report"]>; currency: string }) {
  const { totals } = report;
  return (
    <>
      <dl className="totals">
        <div><dt>Revenue</dt><dd>{money(totals.revenue, currency)}</dd></div>
        <div><dt>Orders</dt><dd>{whole(totals.orders)}</dd></div>
        <div><dt>Units</dt><dd>{whole(totals.units)}</dd></div>
      </dl>
      <Lines title="By month" lines={report.by_month} total={report.by_month.length} currency={currency} />
      <Lines title="Top products" lines={report.top_products} total={report.products_total} currency={currency} />
      <Lines title="Top customers" lines={report.top_customers} total={report.customers_total} currency={currency} />
    </>
  );
}

type Line = NonNullable<ReportStatus["report"]>["by_month"][number];

function Lines({ title, lines, total, currency }: { title: string; lines: Line[]; total: number; currency: string }) {
  return (
    <details open={title === "By month"}>
      <summary>{title}{lines.length < total && <span className="soft"> ({lines.length} of {whole(total)})</span>}</summary>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col" className="number">Revenue</th>
              <th scope="col" className="number">Orders</th>
              <th scope="col" className="number">Units</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={`${l.label}-${i}`}>
                <td>{l.label}</td>
                <td className="number">{money(l.revenue, currency)}</td>
                <td className="number">{whole(l.orders)}</td>
                <td className="number">{whole(l.units)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
