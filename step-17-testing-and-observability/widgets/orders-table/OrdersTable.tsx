import { useState } from "react";
import type { OrdersPage } from "../../src/shapes";
import { money, textOf, whole, type ScreenProps } from "../shared/screen";
import "./orders-table.css";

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
      <table className="orders" aria-busy={busy}>
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Customer</th>
            <th scope="col">Items</th>
            <th scope="col" className="number">Total</th>
          </tr>
        </thead>
        <tbody>
          {page.orders.map((o) => (
            // React writes every value as text, so a name that contains HTML stays a name.
            <tr key={o.order_id}>
              <td className="when">
                #{o.order_id}
                <div className="soft">{o.order_date}</div>
              </td>
              <td>
                {o.customer}
                <div className="soft email">{o.customer_email}</div>
              </td>
              <td className="items">{o.items.map((i) => `${i.quantity} × ${i.product}`).join(", ")}</td>
              <td className="number">{money(o.total, page.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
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
