// The screens (MCP Apps). Each one is a single HTML file, built by `npm run build:widgets`,
// that the server hands out as a ui:// resource. A tool points at its screen by URI.
//
// The HTML holds NO company data: it is the same file for everyone. The data arrives in the
// tool result, which was read for the signed-in company only.
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import dashboardHtml from "../widgets/dist/dashboard.html?raw";
import myPlanHtml from "../widgets/dist/my-plan.html?raw";
import orderFormHtml from "../widgets/dist/order-form.html?raw";
import ordersTableHtml from "../widgets/dist/orders-table.html?raw";
import salesChartHtml from "../widgets/dist/sales-chart.html?raw";
import taskStatusHtml from "../widgets/dist/task-status.html?raw";

export const SCREENS = {
  dashboard: "ui://stockroom/dashboard.html",
  ordersTable: "ui://stockroom/orders-table.html",
  salesChart: "ui://stockroom/sales-chart.html",
  orderForm: "ui://stockroom/order-form.html",
  myPlan: "ui://stockroom/my-plan.html",
  taskStatus: "ui://stockroom/task-status.html",
} as const;

const PAGES = [
  { uri: SCREENS.dashboard, name: "Dashboard", description: "One to four blocks that the model chose: figures, charts, orders, draft, import, report", html: dashboardHtml },
  { uri: SCREENS.ordersTable, name: "Orders table", description: "A page of orders, with paging", html: ordersTableHtml },
  { uri: SCREENS.salesChart, name: "Sales chart", description: "Sales totals as a bar chart", html: salesChartHtml },
  { uri: SCREENS.orderForm, name: "Order form", description: "A form that records a new order", html: orderFormHtml },
  { uri: SCREENS.myPlan, name: "My plan", description: "The company's plan and the units used this month", html: myPlanHtml },
  { uri: SCREENS.taskStatus, name: "Task status", description: "How far a report is, then the report", html: taskStatusHtml },
];

export function registerScreens(server: McpServer): void {
  for (const { uri, name, description, html } of PAGES) {
    // No csp entry on purpose: the pages need nothing from outside, so the host's default
    // (block every outside address) is exactly right.
    registerAppResource(server, name, uri, { description, _meta: { ui: { prefersBorder: true } } }, () => ({
      contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: html, _meta: { ui: { prefersBorder: true } } }],
    }));
  }
}
