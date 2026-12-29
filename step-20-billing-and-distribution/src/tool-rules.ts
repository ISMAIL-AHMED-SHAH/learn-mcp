// One line per tool: which permission (OAuth scope) a token needs for it, and whether its answer contains
// text that people typed. Also its title for people. src/gate.ts applies these, and refuses to register a tool that has no line here.
//
// A scope says what the APP may do. It never replaces the role: a member whose app has company:admin is still
// refused by the role check in the tool, which reads the database on every call.
export const SCOPES = {
  "sales:read": "Read your company's sales, reports, policies and events",
  "sales:write": "Save orders, imports, reports and drafts for you",
  "company:admin": "Manage your company: people, settings, playbook, policies and plan (only if you are an admin)",
} as const;
export type Scope = keyof typeof SCOPES;
export const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

// Every app is told to ask for all three when it connects, and the user can switch company:admin off on the
// consent page (src/pages.ts). Asking for it only when somebody calls an admin tool would give fewer tokens
// this power, but in the live test ChatGPT could not ask again, so its admins were locked out.

// free: costs no unit of the company's plan. Only for the two tools that somebody at the limit still needs.
type Rule = { scope: Scope; title: string; free?: true; typedByPeople?: true; search?: true };

export const TOOL_RULES: Record<string, Rule> = {
  answer_business_question: { title: "Answer a business question", scope: "sales:read", typedByPeople: true },
  list_orders: { title: "List orders", scope: "sales:read", typedByPeople: true },
  get_sales_summary: { title: "Sales summary", scope: "sales:read", typedByPeople: true },
  show_dashboard: { title: "Show dashboard", scope: "sales:read", typedByPeople: true },
  open_order_form: { title: "Open order form", scope: "sales:read", typedByPeople: true },
  list_my_companies: { title: "List my companies", scope: "sales:read", typedByPeople: true },
  get_company_settings: { title: "Get company settings", scope: "sales:read" },
  get_company_playbook: { title: "Get company playbook", scope: "sales:read", typedByPeople: true },
  // search: each call also runs an AI model, so it has a lower limit.
  search_sales_policy: { title: "Search sales policies", scope: "sales:read", typedByPeople: true, search: true },
  find_products: { title: "Find products", scope: "sales:read", typedByPeople: true, search: true },
  view_draft: { title: "View draft order", scope: "sales:read", typedByPeople: true },
  get_import_status: { title: "Get import status", scope: "sales:read", typedByPeople: true },
  get_report_status: { title: "Get report status", scope: "sales:read", typedByPeople: true },
  get_my_plan: { title: "Get my plan", scope: "sales:read", free: true },
  list_recent_events: { title: "List recent events", scope: "sales:read", typedByPeople: true },

  create_order: { title: "Create order", scope: "sales:write", typedByPeople: true },
  save_order_form: { title: "Save order form", scope: "sales:write", typedByPeople: true },
  add_to_draft: { title: "Add to draft order", scope: "sales:write", typedByPeople: true },
  clear_draft: { title: "Clear draft order", scope: "sales:write" },
  submit_draft: { title: "Submit draft order", scope: "sales:write", typedByPeople: true },
  bulk_import_orders: { title: "Import orders", scope: "sales:write" },
  start_sales_report: { title: "Start sales report", scope: "sales:write" },
  generate_sales_report: { title: "Generate sales report", scope: "sales:write" },

  approve_report: { title: "Approve report", scope: "company:admin" },
  list_company_members: { title: "List company members", scope: "company:admin", typedByPeople: true },
  list_audit_log: { title: "List audit log", scope: "company:admin", typedByPeople: true },
  update_company_settings: { title: "Update company settings", scope: "company:admin" },
  update_company_playbook: { title: "Update company playbook", scope: "company:admin", typedByPeople: true },
  add_policy_document: { title: "Add policy document", scope: "company:admin" },
  invite_member: { title: "Invite member", scope: "company:admin" },
  upgrade_plan: { title: "Upgrade plan", scope: "company:admin", free: true },
  remove_member: { title: "Remove member", scope: "company:admin" },
};
