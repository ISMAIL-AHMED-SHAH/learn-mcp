import { useState } from "react";
import type { PurchaseOrder as Data } from "../../src/shapes";
import { OrderBadge } from "../library/Badge";
import { DataTable } from "../library/DataTable";
import { dayName, money, whole } from "../library/format";
import { textOf, type ScreenProps } from "../shared/screen";
import "../library/library.css";
import "./purchase-order.css";

export function PurchaseOrder({ app, data }: ScreenProps<Data>) {
  const [order, setOrder] = useState(data);
  return <OrderCard order={order} onSent={async () => {
    const result = await app.callServerTool({ name: "mark_order_sent", arguments: { order_no: order.order_no } });
    if (result.isError || !result.structuredContent) return textOf(result) || "It was not saved.";
    setOrder(result.structuredContent as Data);
    app.updateModelContext({ content: [{ type: "text", text: `The user marked order #${order.order_no} as sent, with the button on the card. Do not mark it again.` }] }).catch(() => {});
    return "";
  }} />;
}

// Also drawn by the reorder form, after it saved an order. onSent: gives the problem as text, or nothing.
export function OrderCard({ order: o, onSent }: { order: Data; onSent?: () => Promise<string> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function sent() {
    setBusy(true);
    setProblem(await onSent!().catch(() => "No answer came back. Ask in the chat whether the order is marked as sent."));
    setBusy(false);
  }
  return (
    <article>
      <div className="head">
        <div>
          <h1>Purchase order #{o.order_no}</h1>
          <p className="soft">{o.supplier}{o.supplier_contact && `, ${o.supplier_contact}`}</p>
        </div>
        <span role="status"><OrderBadge status={o.status} late={o.late} /></span>
      </div>
      <DataTable
        rows={o.lines} keyOf={(l) => l.sku}
        columns={[
          { title: "Product", cell: (l) => <>{l.product}<small className="under">{l.sku}</small></> },
          { title: "Quantity", number: true, cell: (l) => <>{whole(l.quantity)}<small className="under">{l.unit}</small></> },
          { title: "Cost", number: true, className: "wide", cell: (l) => money(l.unit_cost, o.currency) },
          { title: "Total", number: true, cell: (l) => money(l.line_total, o.currency) },
        ]}
      />
      <p className="sum">Total <b>{money(o.total, o.currency)}</b></p>
      {o.status === "waiting_approval" && <p className="soft">Above the limit of {money(o.approval_limit, o.currency)}. A manager can approve it in the chat.</p>}
      {o.expected_date && o.status !== "received" && o.status !== "cancelled" && <p className={o.late ? "problem" : "soft"}>Expected {dayName(o.expected_date)}</p>}
      {o.note && <p>Note: {o.note}</p>}
      {o.cancel_reason && <p>Cancelled because: {o.cancel_reason}</p>}
      <ol className="history" aria-label="History">
        {o.history.map((h) => <li key={h.what}><b>{h.what}</b> <span className="soft">{h.at}, {h.by ?? "by the rule: not above the limit"}</span></li>)}
      </ol>
      {o.message_for_supplier && (
        <details>
          <summary>Text for the supplier</summary>
          <p className="soft">Copy it and send it yourself. Nothing is sent from here.</p>
          <textarea readOnly aria-label="Text for the supplier" rows={Math.min(14, o.message_for_supplier.split("\n").length + 1)} value={o.message_for_supplier} onFocus={(e) => e.currentTarget.select()} />
        </details>
      )}
      {problem && <p role="alert" className="problem">{problem}</p>}
      {onSent && o.status === "approved" && <div className="controls paging"><button type="button" className="main" disabled={busy} onClick={sent}>{busy ? "Saving…" : "I have sent it"}</button></div>}
    </article>
  );
}
