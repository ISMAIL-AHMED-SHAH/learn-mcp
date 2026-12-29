import { useState } from "react";
import type { OrderRow, OrdersPage } from "../../src/shapes";
import { DataTable, type Column } from "../library/DataTable";
import { money, whole } from "../library/format";
import { textOf, type ScreenProps } from "../shared/screen";
import "../library/library.css";
import "./orders-table.css";

// React writes every value as text, so a name that contains HTML stays a name.
const columns = (currency: string): Column<OrderRow>[] => [
  { title: "Order", className: "when", cell: (o) => <>#{o.order_id}<div className="soft">{o.order_date}</div></> },
  { title: "Customer", cell: (o) => <>{o.customer}<div className="soft email">{o.customer_email}</div></> },
  { title: "Items", className: "items", cell: (o) => o.items.map((i) => `${i.quantity} × ${i.product}`).join(", ") },
  { title: "Total", number: true, cell: (o) => money(o.total, currency) },
];

export function OrdersTable({ app, data, input }: ScreenProps<OrdersPage>) {
  // Pages already seen are kept, so Previous needs no call to the server.
  const [pages, setPages] = useState([data]);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const page = pages[at];
  const before = pages.slice(0, at).reduce((n, p) => n + p.orders.length, 0);

  async function next() {
    setProblem("");
    if (at + 1 < pages.length) return setAt(at + 1);
    setBusy(true);
    try {
      // The widget has no token and no address to call. It asks the host, and the host calls
      // the server as the signed-in user, with every check a call from the model gets.
      const result = await app.callServerTool({
        name: "list_orders",
        arguments: { ...input, cursor: page.next_cursor },
      });
      if (result.isError || !result.structuredContent) setProblem(textOf(result) || "The next page did not load.");
      else {
        const loaded = result.structuredContent as OrdersPage;
        setPages((old) => [...old, loaded]);
        setAt(at + 1);
      }
    } catch {
      setProblem("The next page did not load. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (page.orders.length === 0) return <p className="note">No orders match.</p>;
  return (
    <>
      <div className="head">
        <h1>Orders</h1>
        <p className="soft" role="status">
          {whole(before + 1)} to {whole(before + page.orders.length)} of {whole(page.matching_orders)}
        </p>
      </div>
      <DataTable className="orders" busy={busy} columns={columns(page.currency)} rows={page.orders} keyOf={(o) => o.order_id} />
      {problem && <p role="alert" className="problem">{problem}</p>}
      {(at > 0 || page.next_cursor) && (
        <nav aria-label="Pages of orders">
          <button type="button" disabled={at === 0 || busy} onClick={() => setAt(at - 1)}>Previous</button>
          <button type="button" disabled={!page.next_cursor || busy} onClick={next}>{busy ? "Loading…" : "Next"}</button>
        </nav>
      )}
    </>
  );
}
