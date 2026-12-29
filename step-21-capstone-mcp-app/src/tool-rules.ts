// One line per tool: which permission (OAuth scope) a token needs for it, its title for people, and whether its answer
// contains text that people typed. src/gate.ts applies these, and refuses to register a tool that has no line here.
//
// A scope says what the APP may do. It never replaces the role: a member whose app has company:admin is still
// refused by the role check in the tool, which uses the role read from the database for this call.
export const SCOPES = {
  "stock:read": "Read your company's stock, suppliers and purchase orders",
  "stock:write": "Record stock changes and make purchase orders for you",
  "company:admin": "Manage your company: approvals, products, suppliers, people, settings and playbook (only if you are an admin)",
} as const;
export type Scope = keyof typeof SCOPES;
export const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

// Every app is told to ask for all three when it connects, and the user can switch company:admin off on the
// consent page (src/pages.ts). In the live tests of step 16 ChatGPT could not ask for a scope later, so asking
// only when somebody calls a manager's tool would lock its managers out.

type Rule = { scope: Scope; title: string; typedByPeople?: true };
const read = (title: string): Rule => ({ scope: "stock:read", title, typedByPeople: true });
const write = (title: string): Rule => ({ scope: "stock:write", title, typedByPeople: true });
const admin = (title: string): Rule => ({ scope: "company:admin", title, typedByPeople: true });

export const TOOL_RULES: Record<string, Rule> = {
  show_stock: read("Stock table"),
  show_inventory_dashboard: read("Inventory dashboard"),
  list_stock_movements: read("Stock movements"),
  list_suppliers: read("Suppliers"),
  list_purchase_orders: read("Purchase orders"),
  show_purchase_order: read("Purchase order"),
  open_reorder_form: read("Reorder form"),
  view_draft: read("View draft order"),
  get_company_playbook: read("Company playbook"),
  get_company_settings: { scope: "stock:read", title: "Company settings" },
  list_my_companies: read("My companies"),

  add_to_draft: write("Change draft order"),
  clear_draft: { scope: "stock:write", title: "Clear draft order" },
  submit_draft: write("Submit draft order"),
  save_reorder_form: write("Save reorder form"),
  record_stock_movement: write("Record stock change"),
  mark_order_sent: write("Mark order as sent"),
  receive_delivery: write("Receive delivery"),

  approve_purchase_order: admin("Approve purchase order"),
  cancel_purchase_order: admin("Cancel purchase order"),
  save_product: admin("Save product"),
  save_supplier: admin("Save supplier"),
  update_company_settings: { scope: "company:admin", title: "Change company settings" },
  update_company_playbook: admin("Change company playbook"),
  list_company_members: admin("Company members"),
  invite_member: { scope: "company:admin", title: "Invite member" },
  remove_member: { scope: "company:admin", title: "Remove member" },
  list_audit_log: admin("Audit log"),
};
