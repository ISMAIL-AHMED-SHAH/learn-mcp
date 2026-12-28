// The sales tools and the screen each one shows. The model never picks a screen directly: it
// picks a TOOL by its description, and the tool names its screen in _meta.ui.resourceUri. So
// each description says which question it answers and what appears.
//
// Every result also carries text, so an AI app without screens still gives a full answer.
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { confirm, confirmationToken, formPass, useFormPass } from "./confirm";
import { announce } from "./event-delivery";
import { FORM_LIST_LIMIT, orderFormData } from "./order-form";
import { limited } from "./rate-limit";
import { recoverable } from "./results";
import { createOrder, listOrders, priceOrder, salesSummary, SUMMARY_GROUPS, type NewOrder, type Order } from "./sales";
import { SCREENS } from "./screens";
import { readSettings } from "./settings";
import { orderFormShape, ordersPageShape, salesSummaryShape, savedOrderShape } from "./shapes";
import type { TenantContext } from "./tenant";
import { asData, plainText } from "./text";

export const dateInput = z.iso.date().refine((d) => d >= "1970-01-01" && d <= "2100-12-31", "Use a date from 1970 to 2100").describe("A date as YYYY-MM-DD");
// One day of slack, because it may already be tomorrow where the company is.
export const orderDate = dateInput.refine((d) => d <= new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), "An order cannot be dated in the future");
const itemsInput = z.array(
  z.strictObject({
    product: plainText(1, 100).describe("Full product name"),
    quantity: z.number().int().min(1).max(1000),
  }),
);

// Where the order form finds its pass in the result of open_order_form. The form reads the same name.
export const FORM_PASS = "stockroom/form_pass";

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
        customer: plainText(1, 100).optional().describe("Part of a customer name, or their email"),
        product: plainText(1, 100).optional().describe("Part of a product name"),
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
        const text = `${head}${more}\n${asData(page.orders.map(orderText).join("\n"))}`;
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
        "Show sales totals (revenue, orders, units) as ONE bar chart, grouped by month, product, customer, city or product category, optionally within a date range. Use it for one question about one thing: 'which product sells best', 'who are our biggest customers', 'revenue by city', 'sales month by month'. Months are newest first; the others are highest revenue first. For how a period went overall, a comparison with the target or the period before, or several things at once ('by city and by category'), use show_dashboard once instead of calling this twice. To see the orders themselves use list_orders.",
      inputSchema: z.object({
        group_by: z.enum(SUMMARY_GROUPS).describe("What each bar totals: month for a trend, the others for a ranking"),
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
          : asData(["label | orders | units | revenue", ...rows.map((r) => `${r.label} | ${r.orders} | ${r.units} | ${r.revenue}`)].join("\n"))) +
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
        customer_email: plainText(3, 200).optional().describe("Email of an existing customer, if known"),
        items: itemsInput.max(20).default([]).describe("Products the user already named"),
      }),
      outputSchema: orderFormShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: SCREENS.orderForm } },
    },
    async (asked, ctx) => {
      const form = await inCompany((query) => orderFormData(query, who.orgId, asked));
      const currency = await currencyOf();
      const text = [
        "Nothing is saved yet. If the user sees the order form, they finish it there: do not call create_order.",
        "If this app shows no form, ask for the customer's email, the products and the quantities, confirm them, then call create_order.",
        asData([
          `Filled in: customer ${form.prefill.customer_email ?? "none"}; items ${form.prefill.items.map((i) => `${i.quantity} x ${i.product}`).join(", ") || "none"}.`,
          ...(form.not_found.length ? [`Not found in this company: ${form.not_found.join(", ")}.`] : []),
          `Products (${currency}): ${form.products.slice(0, 20).map((p) => `${p.name} ${p.list_price}`).join(", ") || "none"}`,
        ].join("\n")),
        ...(form.truncated ? [`Only the first ${FORM_LIST_LIMIT} customers or products are listed.`] : []),
      ].join("\n");
      // _meta goes to the screen and not to the model: with this pass the form may save one order (src/confirm.ts).
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: { currency, ...form },
        _meta: { [FORM_PASS]: await formPass(ctx) },
      };
    },
  );

  const saveOrder = async (input: NewOrder) => {
    const order = await inCompany((query) => createOrder(query, who.orgId, input));
    await announce(events, who); // only puts a note on the queue: no subscriber is waited for
    return {
      content: [{ type: "text" as const, text: `Order saved.\n${asData(orderText(order))}` }],
      structuredContent: { order },
    };
  };

  // No tool can cancel an order, so the person confirms it first.
  server.registerTool(
    "create_order",
    {
      description:
        "Record a new order for one of your company's existing customers in one call, without a form or a draft. Use it only when the user has given every detail in the chat; otherwise use open_order_form, or add_to_draft to build the order over several messages. Give the customer's email and each product's full name with a quantity. Prices come from the catalog and cannot be set. An order cannot be cancelled here, so the user is asked to confirm it before it is saved. Do not call it again for the same order after it succeeds.",
      inputSchema: z.strictObject({
        customer_email: plainText(3, 200).describe("Email of an existing customer"),
        order_date: orderDate.optional().describe("YYYY-MM-DD, not in the future; today if left out"),
        items: itemsInput.min(1).max(20).describe("One line per product"),
        confirmation_token: confirmationToken,
      }),
      outputSchema: savedOrderShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(who, async (input, ctx) => {
      try {
        const planned = await inCompany((query) => priceOrder(query, who.orgId, input));
        const lines = planned.lines.map((l) => `- ${l.quantity} x ${l.product} at ${l.unit_price}`).join("\n");
        const stop = await confirm(who, ctx, {
          tool: "create_order", input, shown: planned, type: "save",
          happens: `Save this order for ${planned.customer} <${planned.customer_email}>, dated ${input.order_date ?? "today"}:\n${lines}\nTotal ${planned.total} ${await currencyOf()}. A saved order cannot be cancelled here.`,
        });
        return stop ?? (await saveOrder(input));
      } catch (error) {
        return recoverable(error);
      }
    }),
  );

  // Only the order form calls this, when the person presses Save. visibility tells the app to hide it from the
  // model. Hiding is not a lock, so the call also needs the pass that only an open form has.
  server.registerTool(
    "save_order_form",
    {
      description: "Used by the order form itself when the user presses Save. Do not call it: it works only from an open form. To record an order use open_order_form or create_order.",
      inputSchema: z.strictObject({
        form_pass: z.string().min(1).max(1000).describe("Given to the form by open_order_form"),
        customer_email: plainText(3, 200),
        order_date: orderDate.optional(),
        items: itemsInput.min(1).max(20),
      }),
      outputSchema: savedOrderShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] } },
    },
    limited(who, async ({ form_pass, ...input }, ctx) => {
      const pass = await useFormPass(who, ctx, form_pass);
      if ("isError" in pass) return pass;
      try {
        return await saveOrder(input);
      } catch (error) {
        // forTenant rolled everything back, so the person can correct the form and press Save again.
        await pass.undo();
        return recoverable(error);
      }
    }),
  );
}
