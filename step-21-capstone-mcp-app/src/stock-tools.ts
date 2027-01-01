// Tools for the stock: the table, the movements, the dashboard, and recording a change.
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { MAX_BLOCKS, PERIODS, readDashboard } from "./dashboard";
import { draftLines } from "./draft";
import { namesIn } from "./identity";
import { limited } from "./rate-limit";
import { recoverable } from "./results";
import { SCREENS } from "./screens";
import { settingsOf } from "./settings";
import { BLOCKS, dashboardShape, MOVEMENT_REASONS, movementsShape, savedMovementShape, stockPageShape, type Block, type Movement, type OrderRow, type StockRow } from "./shapes";
import { CHANGES, hasProducts, listMovements, listStock, recordMovement, SKU, type ChangeReason, type NewMovement } from "./stock";
import type { TenantContext } from "./tenant";
import { asData, plainText } from "./text";

export const day = z.iso.date().describe("YYYY-MM-DD");
export const productInput = plainText(1, 100).describe("The SKU or the full name of a product, in any case");
const READS = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

export const stockLine = (p: StockRow) =>
  `- ${p.sku} ${p.product}: ${p.in_stock} ${p.unit} (${p.status.toUpperCase()}, reorder at ${p.reorder_point}${p.on_order ? `, ${p.on_order} on order` : ""}), supplier ${p.supplier ?? "none"}`;
export const orderLine = (o: OrderRow, currency: string) =>
  `- #${o.order_no} ${o.supplier}: ${o.status}${o.late ? ", LATE" : ""}, ${o.total} ${currency}, ${o.products} product(s), made ${o.created_on}, expected ${o.expected_date ?? "not known yet"}`;

function blockWords(b: Block, currency: string): string[] {
  const bars = (rows: { label: string; value: number }[], unit: string) => (rows.length ? rows.map((r) => `- ${r.label}: ${r.value} ${unit}`) : ["(none)"]);
  switch (b.show) {
    case "kpis":
      return [
        `NOW: stock value ${b.stock_value} ${currency}, ${b.products} products, ${b.running_low} running low (${b.out_of_stock} of them out of stock). ` +
          `Open orders ${b.open_orders_value} ${currency}, ${b.waiting_approval} waiting for approval, ${b.late_deliveries} late.`,
        `IN THE PERIOD: ${b.units_sold} units sold, before ${b.units_sold_before} (${b.change_percent === null ? "nothing to compare with" : `${b.change_percent}%`}).`,
      ];
    case "running_low":
      return [`Running low now: ${b.matching_products}, the most urgent ${b.rows.length}:`, ...b.rows.map(stockLine)];
    case "sold_by_month":
      return ["Units sold by month:", ...bars(b.rows, "units")];
    case "top_products":
      return ["Most sold in the period:", ...bars(b.rows, "units")];
    case "value_by_supplier":
      return ["Stock value now, by preferred supplier:", ...bars(b.rows, currency)];
    case "open_orders":
      return [`Open orders now: ${b.matching_orders}, the latest ${b.rows.length}:`, ...b.rows.map((o) => orderLine(o, currency))];
    case "urgent_buying":
      return [
        `Urgent buying in the period: ${b.purchases} purchase(s), ${b.paid} ${currency} paid. That is ${b.paid_more} ${currency} more than from the usual suppliers; in the days before it was ${b.paid_more_before}.` +
          (b.not_compared ? ` ${b.not_compared} purchase(s) could not be compared, because the product has no usual supplier.` : ""),
        "Paid, by product:", ...bars(b.rows, currency),
      ];
    case "draft":
      return b.draft.has_draft ? ["Draft order, NOT saved yet:", ...draftLines(b.draft), ...b.draft.problems] : ["Draft order: there is none."];
  }
}

export function registerStockTools(server: McpServer, who: TenantContext, authDb: D1Database): void {
  registerAppTool(
    server,
    "show_stock",
    {
      description:
        "Show products with their stock in an interactive table: how many are there, how many are on order, the reorder point and the supplier. Use it for 'what do we have', 'how many boxes of tape are left', and with show = running_low for 'what is running low' or 'what must we reorder'. " +
        "Also use it to find a product's SKU. Stock is the sum of all recorded movements. The user pages in the table; to read further yourself, call again with next_cursor. For an overview with figures and charts use show_inventory_dashboard. To order, use open_reorder_form.",
      inputSchema: z.object({
        show: z.enum(["all", "running_low"]).default("all").describe("running_low: only products at or below their reorder point, and those that are out"),
        search: plainText(1, 100).optional().describe("Part of a product's name or SKU"),
        supplier: plainText(1, 100).optional().describe("Part of the preferred supplier's name"),
        limit: z.number().int().min(1).max(50).default(20).describe("Products per page"),
        cursor: z.string().regex(SKU, "Use next_cursor from the page before").optional().describe("next_cursor from the page before"),
      }),
      outputSchema: stockPageShape,
      annotations: READS,
      _meta: { ui: { resourceUri: SCREENS.stockTable } },
    },
    async ({ limit, cursor, ...filter }) => {
      const { empty, ...page } = await who.inCompany(async (query) => {
        const found = { currency: (await settingsOf(query, who.orgId)).currency, ...(await listStock(query, who.orgId, filter, limit, cursor)) };
        return { ...found, empty: found.matching_products === 0 && !(await hasProducts(query, who.orgId)) };
      });
      // An invited person also has a company of their own, which is empty. Choosing it by mistake looks like "no stock".
      const wrong = empty ? "\nThis company has no products at all. If the user expected stock here, the connection may be for the wrong company: check it with list_my_companies before you add anything." : "";
      const head = `${page.matching_products} product(s) match, ${page.running_low} of them running low; ${page.products.length} on this page.`;
      const more = page.next_cursor ? `\nMore: call again with cursor "${page.next_cursor}".` : "";
      return { content: [{ type: "text" as const, text: `${head}${more}${wrong}\n${asData(page.products.map(stockLine).join("\n"))}` }], structuredContent: page };
    },
  );

  registerAppTool(
    server,
    "show_inventory_dashboard",
    {
      description:
        "Show ONE screen that answers a broad question about the stockroom, made of 1 to 4 blocks that you choose. Use it for 'how is the stockroom doing', 'give me an overview', 'what needs my attention', 'how much extra did urgent buying cost us' (block urgent_buying, which has the total and the difference already), or several things together. For one list use the single tool: show_stock, list_purchase_orders.\n" +
        "Blocks: kpis (stock value, running low, approvals waiting, late deliveries, units sold against the period before); running_low (the 10 most urgent products); sold_by_month (six months); top_products (most sold in the period); " +
        "value_by_supplier (money in stock); open_orders (not received yet); urgent_buying (what was bought in the market because it ran out, and how much more it cost); draft (the user's own draft order).\n" +
        "Good choices: overview = kpis, running_low, sold_by_month. What needs attention = kpis, running_low, open_orders. What sells = sold_by_month, top_products. Where is our money = kpis, value_by_supplier. What does running out cost us = urgent_buying, running_low.\n" +
        "Call it once per question, and do not repeat its figures in a table. Afterwards say in one or two sentences what stands out.",
      inputSchema: z
        .strictObject({
          blocks: z.array(z.enum(BLOCKS)).min(1).max(MAX_BLOCKS).refine((b) => new Set(b).size === b.length, "Name each block once").describe("What to show, most important first"),
          period: z.enum(PERIODS).optional().describe("For units sold, top_products and urgent_buying. The server works out the days. last_30_days when left out"),
          from_date: day.optional().describe("First day of any other period. Give to_date too, and no period"),
          to_date: day.optional().describe("Last day"),
        })
        .refine((i) => Boolean(i.from_date) === Boolean(i.to_date), "Give both from_date and to_date")
        .refine((i) => !(i.period && i.from_date), "Give a period or two dates, not both")
        .refine((i) => !i.from_date || !i.to_date || i.from_date <= i.to_date, "from_date must not be after to_date"),
      outputSchema: dashboardShape,
      annotations: READS,
      _meta: { ui: { resourceUri: SCREENS.dashboard } },
    },
    async ({ blocks, period, from_date, to_date }) => {
      try {
        const draft = blocks.includes("draft") ? await who.state.getDraft() : null;
        const asked = from_date && to_date ? { from_date, to_date } : (period ?? "last_30_days");
        const data = await who.inCompany((query) => readDashboard(query, who.orgId, draft, blocks, asked));
        const { compared_with: old } = data.period;
        const head = `Today is ${data.today}. ${data.period.name}: ${data.period.from_date} to ${data.period.to_date}, compared with ${old.from_date} to ${old.to_date}.`;
        const text = data.blocks.map((b) => blockWords(b, data.currency).join("\n")).join("\n\n");
        return { content: [{ type: "text" as const, text: `${head}\n${asData(text)}` }], structuredContent: data };
      } catch (error) {
        return recoverable(error);
      }
    },
  );

  server.registerTool(
    "list_stock_movements",
    {
      description:
        "List the changes of stock, newest first: when, which product, how many, why and who. Use it for 'why did the stock of tape drop', 'what was damaged last week', 'who changed this'. net_change is the sum over ALL matching movements, so for 'how many did we sell' filter by reason = sold and use it. It has no screen: answer in a sentence or a short table.",
      inputSchema: z.object({
        product: productInput.optional(),
        reason: z.enum(MOVEMENT_REASONS).optional(),
        from_date: day.optional(),
        to_date: day.optional().describe("Last day, included"),
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().regex(/^\d{4}-\d\d-\d\dT[\d:.]{15}Z~\d{1,18}$/, "Use next_cursor from the page before").optional(),
      }),
      outputSchema: movementsShape,
      annotations: READS,
    },
    async ({ limit, cursor, ...filter }) => {
      try {
        const page = await who.inCompany(async (query) => listMovements(query, who.orgId, (await settingsOf(query, who.orgId)).time_zone, filter, limit, cursor));
        const nameOf = await namesIn(authDb, who.orgId);
        const movements = page.rows.map(({ user_id, cursor: _, ...m }) => ({ ...m, by: nameOf(user_id) })) as Movement[];
        const lines = movements.map((m) => `- ${m.at} ${m.sku} ${m.product}: ${m.change > 0 ? "+" : ""}${m.change} ${m.reason}${m.order_no ? ` of order #${m.order_no}` : ""}${m.paid_total === null ? "" : `, paid ${m.paid_total}`}, by ${m.by}${m.note ? `. Note: ${m.note}` : ""}`);
        const head = `${page.matching_movements} movement(s) match. Together they change the stock by ${page.net_change}.${page.next_cursor ? ` More: call again with cursor "${page.next_cursor}".` : ""}`;
        return {
          content: [{ type: "text" as const, text: `${head}\n${asData(lines.join("\n") || "(none)")}` }],
          structuredContent: { matching_movements: page.matching_movements, net_change: page.net_change, movements, next_cursor: page.next_cursor },
        };
      } catch (error) {
        return recoverable(error);
      }
    },
  );

  server.registerTool(
    "record_stock_movement",
    {
      description:
        "Record ONE change of stock that really happened. For sold, damaged, returned_by_customer, returned_to_supplier and urgent_purchase give quantity, always as a positive number: the server knows if it is added or taken away. After counting a shelf use count_correction and give counted, the number that is really there. " +
        "urgent_purchase is something bought in the market or a shop because it ran out, without a purchase order: give paid_total too, the money paid for all of it together, and ask the user if they did not say it. " +
        "Never use it for a delivery of a purchase order: use receive_delivery. Stock cannot go below zero. If the product is not found, search with show_stock and ask the user which one they mean; do not add a new product for it. Afterwards tell the user what was recorded and how many are left. Do not repeat a call that succeeded, because it would count twice. A wrong entry is not deleted: record the opposite, or a count_correction.",
      inputSchema: z
        .strictObject({
          product: productInput,
          reason: z.enum([...(Object.keys(CHANGES) as ChangeReason[]), "count_correction"]),
          quantity: z.number().int().min(1).max(100_000).optional().describe("How many. Not for count_correction"),
          counted: z.number().int().min(0).max(1_000_000).optional().describe("Only for count_correction: how many are on the shelf now"),
          paid_total: z.number().min(0).max(1_000_000_000).multipleOf(0.01).optional().describe("Only for urgent_purchase: the money paid for all of it together, in the company's currency"),
          note: plainText(0, 200).default("").describe("A short reason, if the user gave one"),
        })
        .refine((i) => (i.reason === "count_correction") === (i.counted !== undefined), "count_correction needs counted, and the other reasons do not take it")
        .refine((i) => (i.reason !== "count_correction") === (i.quantity !== undefined), "Give quantity for every reason but count_correction")
        .refine((i) => (i.reason === "urgent_purchase") === (i.paid_total !== undefined), "urgent_purchase needs paid_total, and the other reasons do not take it"),
      outputSchema: savedMovementShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(who, async (input) => {
      try {
        const saved = await who.inCompany((query) => recordMovement(query, who, input as NewMovement));
        const low = saved.status === "ok" ? "" : ` It is ${saved.status === "out" ? "OUT OF STOCK" : "RUNNING LOW"} now (reorder point ${saved.reorder_point}).`;
        const more = saved.paid_more === null ? "" : ` Paid ${Math.abs(saved.paid_more)} ${saved.paid_more < 0 ? "less" : "more"} than from the usual supplier.`;
        return { content: [{ type: "text" as const, text: `Recorded: ${saved.change > 0 ? "+" : ""}${saved.change}. Now in stock: ${saved.in_stock}.${low}${more}\n${asData(`${saved.sku} ${saved.product}`)}` }], structuredContent: saved };
      } catch (error) {
        return recoverable(error);
      }
    }),
  );
}
