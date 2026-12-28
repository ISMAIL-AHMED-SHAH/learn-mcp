import { useEffect, useState } from "react";
import type { ReportStatus } from "../../src/shapes";
import { Progress, Report, REPORT_STATES } from "../library/Report";
import { textOf, type ScreenProps } from "../shared/screen";
import "../library/library.css";
import "./task-status.css";

const POLL_MS = 3000;
const MAX_CHECKS = 200; // about 10 minutes, then the user can press the button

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
        <span className={`state ${status.state}`} role="status">{REPORT_STATES[status.state]}</span>
      </div>
      {isMoving(status) && <Progress done={status.orders_read} total={status.orders_total} what="orders read" />}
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
