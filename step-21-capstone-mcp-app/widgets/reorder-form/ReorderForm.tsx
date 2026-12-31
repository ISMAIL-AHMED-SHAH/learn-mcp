import { useState } from "react";
import type { PurchaseOrder, ReorderForm as Data } from "../../src/shapes";
import { Field } from "../library/Field";
import { money, whole } from "../library/format";
import { OrderCard } from "../purchase-order/PurchaseOrder";
import { textOf, type ScreenProps } from "../shared/screen";
import "../library/library.css";
import "./reorder-form.css";

const MAX_QUANTITY = 100_000; // the server checks the same limits again
const MAX_LINES = 50;
const FORM_PASS = "stockroom/form_pass"; // the same name as in src/order-tools.ts

export function ReorderForm({ app, data, meta }: ScreenProps<Data>) {
  const [name, setName] = useState(data.prefill.supplier ?? "");
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(data.prefill.items.map((i) => [i.sku, String(i.quantity)])));
  const [state, setState] = useState<"editing" | "saving" | "unsure">("editing");
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState<PurchaseOrder | null>(null);
  const supplier = data.suppliers.find((s) => s.name === name);

  function choose(next: string) {
    setName(next);
    // Another supplier sells other things, so the form starts again with what the rules suggest there.
    const products = data.suppliers.find((s) => s.name === next)?.products ?? [];
    setAmounts(Object.fromEntries(products.filter((p) => p.suggested > 0).map((p) => [p.sku, String(p.suggested)])));
  }
  const items = (supplier?.products ?? []).flatMap((p) => (Number(amounts[p.sku]) > 0 ? [{ ...p, quantity: Number(amounts[p.sku]) }] : []));
  const wrong = items.find((i) => !Number.isInteger(i.quantity) || i.quantity > MAX_QUANTITY);
  const total = items.reduce((sum, i) => sum + i.quantity * i.unit_cost, 0);

  // A plain button, not a form submit: a chat's sandbox may block submitting forms.
  async function save() {
    if (state !== "editing") return; // a double click must not save two orders
    if (items.length === 0) return setProblem("Enter a quantity for at least one product.");
    if (items.length > MAX_LINES) return setProblem(`One order can have ${MAX_LINES} products.`);
    if (wrong) return setProblem(`${wrong.product}: use a whole number up to ${whole(MAX_QUANTITY)}.`);
    setState("saving");
    setProblem("");
    try {
      // A tool only for this form: pressing Save is the user's yes, and the pass proves that a form is open.
      const result = await app.callServerTool({
        name: "save_reorder_form",
        arguments: { form_pass: typeof meta[FORM_PASS] === "string" ? meta[FORM_PASS] : "missing", supplier: name, items: items.map(({ sku, quantity }) => ({ sku, quantity })) },
      });
      if (result.isError || !result.structuredContent) {
        setProblem(textOf(result) || "The order was not saved.");
        return setState("editing");
      }
      const order = result.structuredContent as PurchaseOrder;
      setSaved(order);
      // Tell the model quietly, so it does not make the same order again. Not every host supports it.
      const text = `The user saved purchase order #${order.order_no} (total ${order.total} ${order.currency}, status ${order.status}) in the reorder form. Do not make it again.`;
      app.updateModelContext({ content: [{ type: "text", text }] }).catch(() => {});
    } catch {
      setState("unsure"); // no answer came back, so the order may or may not exist
    }
  }

  if (saved) return <><p role="status" className="done">✓ Saved. {saved.next_step}</p><OrderCard order={saved} /></>;
  if (state === "unsure") return <p role="alert" className="problem">No answer came back, so this order may already be saved. Ask in the chat for the latest purchase orders before you try again.</p>;
  if (data.suppliers.length === 0) return <p className="note">No supplier sells a product yet. A manager can add them in the chat.</p>;
  const saving = state === "saving";
  return (
    <div aria-busy={saving}>
      <div className="head"><h1>Reorder</h1>{supplier && <span className="soft">Delivers in {supplier.delivery_days} {supplier.delivery_days === 1 ? "day" : "days"}</span>}</div>
      {data.not_found.length > 0 && <p className="problem">Not found, so not filled in: {data.not_found.join(", ")}</p>}
      <fieldset disabled={saving}>
        <Field label="Supplier">
          <select value={name} onChange={(e) => choose(e.target.value)}>
            <option value="" disabled>Choose a supplier</option>
            {data.suppliers.map((s) => {
              const due = s.products.filter((p) => p.suggested > 0).length;
              return <option key={s.name} value={s.name}>{s.name}{due ? ` (${due} to reorder)` : ""}</option>;
            })}
          </select>
        </Field>
        <ul className="lines">
          {supplier?.products.map((p) => (
            <li key={p.sku}>
              <div className="what">
                <span>{p.product}</span>
                <small className="under">
                  {whole(p.in_stock)} {p.unit} left{p.on_order > 0 && `, ${whole(p.on_order)} on order`}, reorder at {whole(p.reorder_point)} · {money(p.unit_cost, data.currency)}
                </small>
              </div>
              <input
                type="number" min={0} max={MAX_QUANTITY} step={1} inputMode="numeric" aria-label={`Quantity of ${p.product}`} placeholder="0"
                value={amounts[p.sku] ?? ""} onChange={(e) => setAmounts((old) => ({ ...old, [p.sku]: e.target.value }))}
              />
            </li>
          ))}
        </ul>
      </fieldset>
      {data.truncated && <p className="soft">Not every product is listed. If one is missing, order it in the chat.</p>}
      {supplier && total > 0 && total < supplier.minimum_order && <p className="caution">Below this supplier's minimum order of {money(supplier.minimum_order, data.currency)}.</p>}
      {total > data.approval_limit && <p className="caution">Above the limit of {money(data.approval_limit, data.currency)}: a manager must approve it.</p>}
      {problem && <p role="alert" className="problem">{problem}</p>}
      <div className="foot">
        <p>Total <b>{money(total, data.currency)}</b></p>
        <button type="button" className="main" disabled={saving || !supplier} onClick={save}>{saving ? "Saving…" : "Save order"}</button>
      </div>
    </div>
  );
}
