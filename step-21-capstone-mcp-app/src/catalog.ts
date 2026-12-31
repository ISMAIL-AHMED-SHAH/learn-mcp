// Products and suppliers. Each query names the company ($1) AND runs under row-level security.
import { ToolError, type Query } from "./db";
import { findSupplier } from "./orders";
import { addMovement, findProducts, like } from "./stock";

type Person = { orgId: string; userId: string };
const MAX_PRODUCTS_SHOWN = 30;

export async function listSuppliers(query: Query, orgId: string, search: string | undefined, limit: number) {
  const params = [orgId, search ? like(search) : null];
  const [count] = await query("select count(*)::int as n from public.suppliers where org_id = $1 and ($2::text is null or name ilike $2)", params);
  const rows = await query(
    `select s.name, s.contact, s.delivery_days, s.minimum_order::float8 as minimum_order, s.return_days, s.payment_days, s.note,
       coalesce((select json_agg(json_build_object('sku', p.sku, 'product', p.name, 'unit_cost', sp.unit_cost::float8, 'preferred', sp.preferred) order by p.sku)
                 from public.supplier_products sp join public.products p on p.org_id = sp.org_id and p.id = sp.product_id
                 where sp.org_id = s.org_id and sp.supplier_id = s.id), '[]') as products
     from public.suppliers s where s.org_id = $1 and ($2::text is null or s.name ilike $2) order by (lower(s.name) = lower($4::text)) desc nulls last, lower(s.name) limit $3`, [...params, limit, search ?? null]);
  const suppliers = rows.map((r) => {
    const products = r.products as { sku: string; product: string; unit_cost: number; preferred: boolean }[];
    return { ...r, products: products.slice(0, MAX_PRODUCTS_SHOWN), more_products: Math.max(0, products.length - MAX_PRODUCTS_SHOWN) };
  });
  return { matching_suppliers: Number(count.n), suppliers };
}

export type SupplierInput = { name: string; contact?: string; delivery_days?: number; minimum_order?: number; return_days?: number; payment_days?: number; note?: string };

// Only what is given changes. A new supplier needs its delivery days, because "late" is counted from them.
export async function saveSupplier(query: Query, orgId: string, input: SupplierInput): Promise<"added" | "changed"> {
  const old = await findSupplier(query, orgId, input.name);
  const values = [input.contact ?? null, input.delivery_days ?? null, input.minimum_order ?? null, input.return_days ?? null, input.payment_days ?? null, input.note ?? null];
  if (old) {
    await query(
      `update public.suppliers set contact = coalesce($3, contact), delivery_days = coalesce($4, delivery_days), minimum_order = coalesce($5, minimum_order),
         return_days = coalesce($6, return_days), payment_days = coalesce($7, payment_days), note = coalesce($8, note) where org_id = $1 and id = $2`,
      [orgId, old.id, ...values]);
    return "changed";
  }
  if (input.delivery_days === undefined) throw new ToolError(`"${input.name}" is a new supplier, so delivery_days is needed too. Ask the user how many days a delivery takes. Nothing was saved.`);
  await query(
    `insert into public.suppliers (org_id, name, contact, delivery_days, minimum_order, return_days, payment_days, note)
     values ($1, $2, coalesce($3, ''), $4, coalesce($5, 0), coalesce($6, 0), coalesce($7, 0), coalesce($8, ''))`, [orgId, input.name, ...values]);
  return "added";
}

export type ProductInput = {
  sku: string; name?: string; unit?: string; reorder_point?: number; reorder_quantity?: number;
  supplier?: string; unit_cost?: number; preferred?: boolean; opening_stock?: number;
};

export async function saveProduct(query: Query, who: Person, input: ProductInput): Promise<"added" | "changed"> {
  const [found] = await findProducts(query, who.orgId, [input.sku]);
  const old = found?.sku === input.sku ? found : null; // not a product that is only NAMED like this SKU
  let id = old?.id;
  if (input.name) {
    const [same] = await query("select sku from public.products where org_id = $1 and lower(name) = lower($2) and sku <> $3", [who.orgId, input.name, input.sku]);
    if (same) throw new ToolError(`The name "${input.name}" is already used by the product ${same.sku}. Nothing was saved.`);
  }
  if (old) {
    if (input.opening_stock !== undefined) throw new ToolError(`${input.sku} exists already, so it has no opening stock. Record a count_correction with record_stock_movement. Nothing was saved.`);
    await query(
      `update public.products set name = coalesce($3, name), unit = coalesce($4, unit), reorder_point = coalesce($5, reorder_point), reorder_quantity = coalesce($6, reorder_quantity)
       where org_id = $1 and id = $2`, [who.orgId, id, input.name ?? null, input.unit ?? null, input.reorder_point ?? null, input.reorder_quantity ?? null]);
  } else {
    if (!input.name) throw new ToolError(`${input.sku} is a new product, so it needs a name too. Nothing was saved.`);
    const [row] = await query(
      `insert into public.products (org_id, sku, name, unit, reorder_point, reorder_quantity) values ($1, $2, $3, coalesce($4, 'piece'), coalesce($5, 0), coalesce($6, 1)) returning id`,
      [who.orgId, input.sku, input.name, input.unit ?? null, input.reorder_point ?? null, input.reorder_quantity ?? null]);
    id = String(row.id);
    if (input.opening_stock) await addMovement(query, who, { product_id: id, change: input.opening_stock, reason: "opening", order_no: null, note: "" });
  }
  if (input.supplier !== undefined && input.unit_cost !== undefined) {
    const supplier = await findSupplier(query, who.orgId, input.supplier);
    if (!supplier) throw new ToolError(`There is no supplier called "${input.supplier}". Add it with save_supplier first. Nothing was saved.`);
    const preferred = input.preferred ?? true;
    if (preferred) await query("update public.supplier_products set preferred = false where org_id = $1 and product_id = $2 and supplier_id <> $3", [who.orgId, id, supplier.id]);
    await query(
      `insert into public.supplier_products (org_id, supplier_id, product_id, unit_cost, preferred) values ($1, $2, $3, $4, $5)
       on conflict (org_id, supplier_id, product_id) do update set unit_cost = $4, preferred = $5`, [who.orgId, supplier.id, id, input.unit_cost, preferred]);
  }
  return old ? "changed" : "added";
}
