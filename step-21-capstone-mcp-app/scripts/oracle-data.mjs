// Saves the raw rows for the oracle as two CSV files: every movement and every order line of one company. It adds up
// nothing: that is your work, in Excel.
//   node scripts/oracle-data.mjs <companyId> a|b [--staging|--production]
import { spawnSync } from "node:child_process";

const flags = process.argv.slice(2).filter((a) => a.startsWith("--"));
const [orgId, name] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!/^[A-Za-z0-9_-]{1,64}$/.test(orgId ?? "") || !["a", "b"].includes(name)) throw new Error("Usage: node scripts/oracle-data.mjs <companyId> a|b [--staging|--production]");
const files = {
  [`oracle-movements-${name}.csv`]: `select to_char(m.at at time zone 'Asia/Karachi', 'YYYY-MM-DD') as day, p.sku, p.name as product, m.reason, m.change, m.order_no, m.paid_total
    from stock_movements m join products p on p.org_id = m.org_id and p.id = m.product_id where m.org_id = '${orgId}' order by m.at, p.sku`,
  [`oracle-products-${name}.csv`]: `select p.sku, p.name as product, p.reorder_point, p.reorder_quantity, s.name as preferred_supplier, sp.unit_cost
    from products p left join supplier_products sp on sp.org_id = p.org_id and sp.product_id = p.id and sp.preferred left join suppliers s on s.org_id = sp.org_id and s.id = sp.supplier_id
    where p.org_id = '${orgId}' order by p.sku`,
  [`oracle-orders-${name}.csv`]: `select o.order_no, s.name as supplier, o.status, to_char(o.expected_date, 'YYYY-MM-DD') as expected, p.sku, l.quantity, l.unit_cost
    from purchase_orders o join suppliers s on s.org_id = o.org_id and s.id = o.supplier_id join purchase_order_lines l on l.org_id = o.org_id and l.order_no = o.order_no
    join products p on p.org_id = l.org_id and p.id = l.product_id where o.org_id = '${orgId}' order by o.order_no, p.sku`,
};
for (const [file, sql] of Object.entries(files)) {
  const r = spawnSync(process.execPath, ["scripts/query.mjs", orgId, sql, "--csv", file, ...flags], { stdio: "inherit" });
  if (r.status !== 0) process.exit(1);
}
