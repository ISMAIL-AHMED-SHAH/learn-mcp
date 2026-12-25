// The sales tools and the screen each one shows. The model never picks a screen directly: it
// picks a TOOL by its description, and the tool names its screen in _meta.ui.resourceUri. So
// each description says which question it answers and what appears.
//
// Every result also carries text, so an AI app without screens still gives a full answer.
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { announce } from "./event-delivery";
import { FORM_LIST_LIMIT, orderFormData } from "./order-form";
import { limited } from "./rate-limit";
import { recoverable } from "./results";
import { createOrder, listOrders, salesSummary, SUMMARY_GROUPS, type Order } from "./sales";
import { SCREENS } from "./screens";
import { readSettings } from "./settings";
import { orderFormShape, ordersPageShape, salesSummaryShape, savedOrderShape } from "./shapes";
import type { TenantContext } from "./tenant";

const dateInput = z.iso.date().describe("A date as YYYY-MM-DD");
const itemsInput = z.array(
  z.strictObject({
    product: z.string().trim().min(1).max(100).describe("Full product name"),
    quantity: z.number().int().min(1).max(1000),
  }),
);

export function orderText(o: Order): string {
  const items = o.items.map((i) => `${i.quantity} x ${i.product} @ ${i.unit_price}`).join(", ");
  return `#${o.order_id} ${o.order_date} ${o.customer} <${o.customer_email}> total ${o.total}: ${items}`;
}

export function registerSalesTools(server: McpServer, who: TenantContext, settingsCache: KVNamespace, events: Queue): void {
  const inCompany = who.inCompany;
  const currencyOf = async () => (await readSettings(who, settingsCache)).settings.currency;

  registerAppTool(
    server,
    "list_orders",
    {
      title: "Orders table",
      description:
        "Show individual orders in an interactive table: date, customer, items and total, newest first, with Next and Previous buttons. Use it when the user wants to SEE or FIND orders ('show me last month's orders', 'what did Ayesha buy?'). Filter by date range, by customer (part of the name, or the exact email) or by product (part of the name). The user pages in the table; to read further yourself, call again with the same filters and next_cursor. For totals, trends or rankings use get_sales_summary.",
      inputSchema: z.object({
        from_date: dateInput.optional(),
        to_date: dateInput.optional(),
        customer: z.string().trim().min(1).max(100).optional().describe("Part of a customer name, or their email"),
        product: z.string().trim().min(1).max(100).optional().describe("Part of a product name"),
        limit: z.number().int().min(1).max(50).default(20).describe("Orders per page"),
        cursor: z.string().max(100).optional().describe("next_cursor from the previous page"),
      }),
      outputSchema: ordersPageShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: SCREENS.ordersTable } },
    },
    async ({ limit, cursor, ...filters }) => {
      try {
        const page = await inCompany((query) => listOrders(query, who.orgId, filters, limit, cursor));
        const currency = await currencyOf();
        const head = `${page.matching_orders} order(s) match; ${page.orders.length} on this page. Amounts in ${currency}.`;
        const more = page.next_cursor ? `\nMore: call again with cursor "${page.next_cursor}".` : "";
        const text = `${head}\n${page.orders.map(orderText).join("\n")}${more}`;
        return { content: [{ type: "text" as const, text }], structuredContent: { currency, ...page } };
      } catch (error) {
        return recoverable(error);
      }
    },
  );

  registerAppTool(
    server,
    "get_sales_summary",
    {
      title: "Sales chart",
      description:
        "Show sales totals (revenue, orders, units) as a bar chart, grouped by month, product or customer, optionally within a date range. Use it for 'how much', 'how are sales going', 'compare', trend and 'which is biggest' questions. Months are newest first; products and customers are highest revenue first. It shows totals only: to see the orders themselves use list_orders.",
      inputSchema: z.object({
        group_by: z.enum(SUMMARY_GROUPS).describe("What each bar totals: month for a trend, product or customer for a ranking"),
        from_date: dateInput.optional(),
        to_date: dateInput.optional(),
        limit: z.number().int().min(1).max(24).default(12).describe("Most bars to return"),
      }),
      outputSchema: salesSummaryShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: SCREENS.salesChart } },
    },
    async ({ group_by, limit, ...period }) => {
      const summary = await inCompany((query) => salesSummary(query, who.orgId, group_by, period, limit));
      const currency = await currencyOf();
      const { totals, rows, truncated } = summary;
      const text =
        `Totals: ${totals.orders} orders, ${totals.units} units, revenue ${totals.revenue} ${currency}\n` +
        (rows.length === 0
          ? "(no rows)"
          : ["label | orders | units | revenue", ...rows.map((r) => `${r.label} | ${r.orders} | ${r.units} | ${r.revenue}`)].join("\n")) +
        (truncated ? "\n(more rows not shown: raise 'limit' or narrow the dates)" : "");
      return { content: [{ type: "text" as const, text }], structuredContent: { currency, group_by, ...summary } };
    },
  );

  registerAppTool(
    server,
    "open_order_form",
    {
      title: "Order form",
      description:
        "Open an order form on screen, with the company's customers and products to choose from. Use it when the user wants to enter, add or place a new order. Fill in what they already said (customer email, products, quantities); everything is optional. This saves NOTHING: the user checks the form and presses Save, and the form records the order itself. Do not also call create_order for the same order. If the user talks about a draft, or gives the order bit by bit in the chat, use add_to_draft instead.",
      inputSchema: z.strictObject({
        customer_email: z.string().trim().min(3).max(200).optional().describe("Email of an existing customer, if known"),
        items: itemsInput.max(20).default([]).describe("Products the user already named"),
      }),
      outputSchema: orderFormShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: SCREENS.orderForm } },
    },
    async (asked) => {
      const form = await inCompany((query) => orderFormData(query, who.orgId, asked));
      const currency = await currencyOf();
      const text = [
        "Nothing is saved yet. If the user sees the order form, they finish it there: do not call create_order.",
        "If this app shows no form, ask for the customer's email, the products and the quantities, confirm them, then call create_order.",
        `Filled in: customer ${form.prefill.customer_email ?? "none"}; items ${form.prefill.items.map((i) => `${i.quantity} x ${i.product}`).join(", ") || "none"}.`,
        ...(form.not_found.length ? [`Not found in this company: ${form.not_found.join(", ")}.`] : []),
        ...(form.truncated ? [`Only the first ${FORM_LIST_LIMIT} customers or products are listed.`] : []),
        `Products (${currency}): ${form.products.slice(0, 20).map((p) => `${p.name} ${p.list_price}`).join(", ") || "none"}`,
      ].join("\n");
      return { content: [{ type: "text" as const, text }], structuredContent: { currency, ...form } };
    },
  );

  // No screen of its own: the order form calls it through the host, and so can the model. Either
  // way it is an ordinary call by the signed-in user, checked here like any other.
  server.registerTool(
    "create_order",
    {
      description:
        "Record a new order for one of your company's existing customers in one call, without a form or a draft. Use it only when the user has confirmed every detail in the chat; otherwise use open_order_form, or add_to_draft to build the order over several messages. Give the customer's email and each product's full name with a quantity. Prices come from the catalog and cannot be set. This writes data: do not call it again for the same order after it succeeds.",
      inputSchema: z.strictObject({
        customer_email: z.string().trim().min(3).max(200).describe("Email of an existing customer"),
        order_date: dateInput.optional().describe("YYYY-MM-DD; today if left out"),
        items: itemsInput.min(1).max(20).describe("One line per product"),
      }),
      outputSchema: savedOrderShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(who, async (input) => {
      try {
        const order = await inCompany((query) => createOrder(query, who.orgId, input));
        await announce(events, who); // only puts a note on the queue: no subscriber is waited for
        return {
          content: [{ type: "text" as const, text: `Order saved.\n${orderText(order)}` }],
          structuredContent: { order },
        };
      } catch (error) {
        return recoverable(error);
      }
    }),
  );
}
