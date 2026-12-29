// The screens (MCP Apps). Each one is a single HTML file, built by `npm run build:widgets`,
// that the server hands out as a ui:// resource. A tool points at its screen by URI.
//
// The HTML holds NO company data: it is the same file for everyone. The data arrives in the
// tool result, which was read for the signed-in company only.
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import dashboardHtml from "../widgets/dist/dashboard.html?raw";
import purchaseOrderHtml from "../widgets/dist/purchase-order.html?raw";
import reorderFormHtml from "../widgets/dist/reorder-form.html?raw";
import stockTableHtml from "../widgets/dist/stock-table.html?raw";

export const SCREENS = {
  stockTable: "ui://stockroom/stock-table.html",
  reorderForm: "ui://stockroom/reorder-form.html",
  purchaseOrder: "ui://stockroom/purchase-order.html",
  dashboard: "ui://stockroom/dashboard.html",
} as const;

const PAGES = [
  { uri: SCREENS.stockTable, name: "Stock table", description: "Products with stock, reorder point and supplier, with paging", html: stockTableHtml },
  { uri: SCREENS.reorderForm, name: "Reorder form", description: "A form for one order to one supplier, filled in by the reorder rules", html: reorderFormHtml },
  { uri: SCREENS.purchaseOrder, name: "Purchase order", description: "One purchase order: products, total, history and the text for the supplier", html: purchaseOrderHtml },
  { uri: SCREENS.dashboard, name: "Inventory dashboard", description: "One to four blocks that the model chose", html: dashboardHtml },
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
