// What the reorder form needs: this company's suppliers with what each one sells, and what the rules suggest.
import type { Query } from "./db";
import { settingsOf } from "./settings";
import type { ReorderForm } from "./shapes";
import { STOCK } from "./stock";

const MAX_ROWS = 400;

export type FormRequest = { supplier?: string; items: { product: string; quantity: number }[] };

export async function reorderForm(query: Query, orgId: string, asked: FormRequest): Promise<ReorderForm> {
  const { currency, approval_limit } = await settingsOf(query, orgId);
  const rows = await query(
    `with ${STOCK} select s.name as supplier, s.delivery_days, s.minimum_order::float8 as minimum_order, st.sku, st.product, st.unit, sp.unit_cost::float8 as unit_cost, sp.preferred,
       st.in_stock, st.on_order, st.reorder_point, case when st.in_stock + st.on_order <= st.reorder_point then st.reorder_quantity else 0 end as suggested
     from public.supplier_products sp join public.suppliers s on s.org_id = sp.org_id and s.id = sp.supplier_id join stock st on st.id = sp.product_id
     where sp.org_id = $1 order by lower(s.name), st.sku limit $2`, [orgId, MAX_ROWS + 1]);
  const suppliers = new Map<string, ReorderForm["suppliers"][number]>();
  const due = new Map<string, number>(); // how many of its preferred products each supplier should send
  for (const r of rows.slice(0, MAX_ROWS)) {
    const name = String(r.supplier);
    const one = suppliers.get(name) ?? { name, delivery_days: Number(r.delivery_days), minimum_order: Number(r.minimum_order), products: [] };
    suppliers.set(name, one);
    // A second supplier of the same product suggests nothing, or the shop would order it twice.
    const suggested = r.preferred ? Number(r.suggested) : 0;
    if (suggested > 0) due.set(name, (due.get(name) ?? 0) + 1);
    one.products.push({
      sku: String(r.sku), product: String(r.product), unit: String(r.unit), unit_cost: Number(r.unit_cost), in_stock: Number(r.in_stock),
      on_order: Number(r.on_order), reorder_point: Number(r.reorder_point), suggested,
    });
  }
  const not_found: string[] = [];
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const all = [...suppliers.values()];
  const sells = (s: ReorderForm["suppliers"][number], product: string) => s.products.find((p) => same(p.sku, product) || same(p.product, product));

  let chosen = asked.supplier ? all.find((s) => same(s.name, asked.supplier!)) : undefined;
  if (asked.supplier && !chosen) not_found.push(asked.supplier);
  // No supplier said: the one who sells most of the named products. Nothing named: the one with the most to reorder.
  if (!chosen && !asked.supplier) {
    const score = (s: (typeof all)[number]) => (asked.items.length ? asked.items.filter((i) => sells(s, i.product)).length * 1000 : 0) + (due.get(s.name) ?? 0);
    chosen = [...all].sort((a, b) => score(b) - score(a)).find((s) => score(s) > 0);
  }
  const items: { sku: string; quantity: number }[] = [];
  for (const { product, quantity } of asked.items) {
    const found = chosen && sells(chosen, product);
    const twice = items.find((i) => i.sku === found?.sku);
    if (!found) not_found.push(product);
    else if (twice) twice.quantity += quantity;
    else items.push({ sku: found.sku, quantity });
  }
  if (asked.items.length === 0 && chosen) items.push(...chosen.products.filter((p) => p.suggested > 0).map((p) => ({ sku: p.sku, quantity: p.suggested })));
  return { currency, approval_limit, suppliers: all, truncated: rows.length > MAX_ROWS, prefill: { supplier: chosen?.name ?? null, items: items.slice(0, 50) }, not_found };
}
