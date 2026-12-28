import { useRef, useState } from "react";
import type { OrderForm as OrderFormData, OrderRow, SavedOrder } from "../../src/shapes";
import { Field } from "../library/Field";
import { money } from "../library/format";
import { textOf, type ScreenProps } from "../shared/screen";
import "../library/library.css";
import "./order-form.css";

const MAX_LINES = 20; // the same limits the server checks again on the server
const MAX_QUANTITY = 1000;
type Line = { key: number; product: string; quantity: string };

const FORM_PASS = "stockroom/form_pass"; // the same name as in src/sales-tools.ts

export function OrderForm({ app, data, meta }: ScreenProps<OrderFormData>) {
  const [customer, setCustomer] = useState(data.prefill.customer_email ?? "");
  const [date, setDate] = useState("");
  const [lines, setLines] = useState<Line[]>(() => {
    const filled = data.prefill.items.map((i, key) => ({ key, product: i.product, quantity: String(i.quantity) }));
    return filled.length ? filled : [{ key: 0, product: "", quantity: "1" }];
  });
  const [state, setState] = useState<"editing" | "saving" | "unsure">("editing");
  const [problem, setProblem] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const [saved, setSaved] = useState<OrderRow | null>(null);

  const priceOf = (name: string) => data.products.find((p) => p.name === name)?.list_price ?? 0;
  const total = lines.reduce((sum, l) => sum + priceOf(l.product) * (Number(l.quantity) || 0), 0);
  const change = (key: number, part: Partial<Line>) =>
    setLines((old) => old.map((l) => (l.key === key ? { ...l, ...part } : l)));
  const add = () => setLines((old) => [...old, { key: Math.max(...old.map((l) => l.key)) + 1, product: "", quantity: "1" }]);

  // A plain button, not a form submit: a chat's sandbox may block submitting forms.
  async function save() {
    if (!form.current?.reportValidity()) return; // the browser points at the missing field
    if (state !== "editing") return; // a double click must not save two orders
    setState("saving");
    setProblem("");
    try {
      // A tool only for this form: pressing Save is the user's yes. The pass proves that a form is open. The host
      // sends the call as the signed-in user, and the server checks everything again.
      const result = await app.callServerTool({
        name: "save_order_form",
        arguments: {
          form_pass: typeof meta[FORM_PASS] === "string" ? meta[FORM_PASS] : "missing",
          customer_email: customer,
          ...(date ? { order_date: date } : {}),
          items: lines.map((l) => ({ product: l.product, quantity: Number(l.quantity) })),
        },
      });
      if (result.isError || !result.structuredContent) {
        setProblem(textOf(result) || "The order was not saved.");
        setState("editing");
        return;
      }
      const { order } = result.structuredContent as SavedOrder;
      setSaved(order);
      // Tell the model quietly, so it does not record the same order again. Not every host
      // supports this, and the order is saved either way.
      const text = `The user saved order #${order.order_id} for ${order.customer} (total ${order.total} ${data.currency}) in the order form. Do not create it again.`;
      app.updateModelContext({ content: [{ type: "text", text }] }).catch(() => {});
    } catch {
      // No answer came back, so the order may or may not exist. Saving again could double it.
      setState("unsure");
    }
  }

  if (saved) {
    return (
      <div role="status">
        <h1 className="done">✓ Order #{saved.order_id} saved</h1>
        <p>{saved.customer}, {saved.order_date}</p>
        <ul>{saved.items.map((i) => <li key={i.product_id}>{i.quantity} × {i.product} at {money(i.unit_price, data.currency)}</li>)}</ul>
        <p><b>Total {money(saved.total, data.currency)}</b></p>
      </div>
    );
  }
  if (state === "unsure") {
    return (
      <p role="alert" className="problem">
        No answer came back, so this order may already be saved. Ask in the chat to see the latest orders before entering it again.
      </p>
    );
  }
  if (data.customers.length === 0 || data.products.length === 0) {
    return <p className="note">Your company has no customers or products yet, so there is nothing to order.</p>;
  }
  const saving = state === "saving";
  return (
    <form ref={form} onSubmit={(e) => e.preventDefault()} aria-busy={saving}>
      <div className="head"><h1>New order</h1></div>
      {data.not_found.length > 0 && <p className="problem">Not found, so not filled in: {data.not_found.join(", ")}</p>}
      <fieldset disabled={saving}>
        <div className="row">
          <Field label="Customer" grow>
            <select required value={customer} onChange={(e) => setCustomer(e.target.value)}>
              <option value="">Choose a customer</option>
              {data.customers.map((c) => <option key={c.email} value={c.email}>{c.name} ({c.email})</option>)}
            </select>
          </Field>
          <Field label="Date (today if empty)">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {lines.map((line, i) => (
          <div className="row line" key={line.key} role="group" aria-label={`Item ${i + 1}`}>
            <Field label="Product" grow>
              <select required value={line.product} onChange={(e) => change(line.key, { product: e.target.value })}>
                <option value="">Choose a product</option>
                {data.products.map((p) => (
                  <option key={p.name} value={p.name} disabled={lines.some((l) => l.key !== line.key && l.product === p.name)}>
                    {p.name}, {money(p.list_price, data.currency)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Quantity" className="quantity">
              <input
                type="number" required min={1} max={MAX_QUANTITY} step={1} inputMode="numeric"
                value={line.quantity} onChange={(e) => change(line.key, { quantity: e.target.value })}
              />
            </Field>
            <button type="button" aria-label={`Remove item ${i + 1}`} disabled={lines.length === 1}
              onClick={() => setLines((old) => old.filter((l) => l.key !== line.key))}>Remove</button>
          </div>
        ))}
        <button type="button" disabled={lines.length >= Math.min(MAX_LINES, data.products.length)} onClick={add}>Add another product</button>
      </fieldset>
      {data.truncated && <p className="soft">Not every customer or product is listed. If one is missing, name it in the chat.</p>}
      {problem && <p role="alert" className="problem">{problem}</p>}
      <div className="foot">
        <p>Total <b>{money(total, data.currency)}</b></p>
        <button type="button" className="main" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save order"}</button>
      </div>
    </form>
  );
}
