// The Neon side of a draft order: checking names and showing today's costs. The draft itself is in the
// user's Durable Object (src/user-state.ts).
import { ToolError, type Query } from "./db";
import { findSupplier, planOrder } from "./orders";
import type { DraftView } from "./shapes";
import { closest, findProducts } from "./stock";
import { DRAFT_LIFE_MS, type Draft, type DraftChange } from "./user-state";

export const SUBMITTING =
  "This draft is being submitted, so it cannot be changed. Call submit_draft again to learn the result: the same draft is never saved twice.";

export type AskedChange = { supplier?: string; expected_date?: string; note?: string; items: { product: string; quantity: number }[] };

// Replaces what the user typed with the names in the catalog, so "basmati rice" and "RICE-25" are one line.
// Unknown names are refused here, while the user is still talking about them.
export async function checkNames(query: Query, orgId: string, asked: AskedChange, old: Draft | null): Promise<DraftChange> {
  const unknown: string[] = [];
  let supplier: string | undefined;
  if (asked.supplier) {
    supplier = (await findSupplier(query, orgId, asked.supplier))?.name;
    if (!supplier) unknown.push(`supplier "${asked.supplier}"`);
  }
  const found = await findProducts(query, orgId, asked.items.map((i) => i.product));
  const items = asked.items.map(({ product, quantity }, n) => {
    const known = found[n];
    // Quantity 0 takes a line out, which must work in any case.
    if (!known && quantity > 0) unknown.push(`product "${product}"`);
    return { sku: known?.sku ?? product.toUpperCase(), quantity };
  });
  const lost = asked.items.find((i, n) => !found[n] && i.quantity > 0);
  if (unknown.length) throw new ToolError(`Not found: ${unknown.join(", ")}.${lost ? await closest(query, orgId, lost.product) : ""} The draft was not changed. Search with show_stock or list_suppliers.`);
  const twice = items.find((item, n) => items.findIndex((i) => i.sku === item.sku) !== n);
  if (twice) throw new ToolError(`${twice.sku} is listed twice. Give one line with the whole quantity. The draft was not changed.`);
  // "Add 20 boxes of tape" names no supplier. The first product's preferred one is the best first guess, and the answer shows it.
  const first = items.findIndex((i) => i.quantity > 0);
  if (!supplier && !old?.supplier && first >= 0) {
    const [row] = await query(
      `select s.name from public.supplier_products sp join public.suppliers s on s.org_id = sp.org_id and s.id = sp.supplier_id
       where sp.org_id = $1 and sp.product_id = $2 and sp.preferred`, [orgId, found[first]!.id]);
    if (row) supplier = String(row.name);
  }
  return { supplier, expected_date: asked.expected_date, note: asked.note, items };
}

// The draft as every tool and screen shows it.
export async function draftView(query: Query, orgId: string, draft: Draft | null, currency: string): Promise<DraftView> {
  if (!draft) {
    return { has_draft: false, currency, supplier: null, expected_date: null, note: "", items: [], total: 0, needs_approval: false, problems: [], warnings: [], expires_at: null };
  }
  const plan = await planOrder(query, orgId, planOfDraft(draft));
  return {
    has_draft: true, currency, supplier: draft.supplier, expected_date: draft.expected_date, note: draft.note ?? "",
    items: plan.lines.map(({ sku, product, quantity, unit_cost }) => ({ sku, product, quantity, unit_cost })),
    total: plan.total, needs_approval: plan.needs_approval,
    problems: draft.submitting ? [...plan.problems, SUBMITTING] : plan.problems, warnings: plan.warnings,
    expires_at: new Date(draft.updated_at + DRAFT_LIFE_MS).toISOString(),
  };
}

export const planOfDraft = (d: Draft) => ({ supplier: d.supplier, items: d.items, expected_date: d.expected_date, note: d.note ?? "" });

// The same in words, for the model and for apps without screens.
export function draftLines(d: DraftView): string[] {
  return [
    `Supplier: ${d.supplier ?? "none yet"}`,
    `Expected: ${d.expected_date ?? "counted from the day it is sent"}`,
    ...(d.note ? [`Note: ${d.note}`] : []),
    ...d.items.map((i) => `- ${i.quantity} x ${i.product} (${i.sku}) at ${i.unit_cost ?? "no cost"}`),
    `Total: ${d.total} ${d.currency}${d.needs_approval ? ", ABOVE the approval limit, so a manager must approve it" : ""}`,
  ];
}
