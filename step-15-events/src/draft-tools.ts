// A draft order built over several calls. No tool takes a user, company or draft id: the draft is
// the one in the signed-in user's own Durable Object (who.state).
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ToolError } from "./db";
import { checkNames, describeDraft } from "./draft";
import { announce } from "./event-delivery";
import { limited } from "./rate-limit";
import { recoverable } from "./results";
import { createOrder, orderOfDraft } from "./sales";
import { orderText } from "./sales-tools";
import { readSettings } from "./settings";
import { savedOrderShape } from "./shapes";
import type { TenantContext } from "./tenant";
import { DRAFT_LIFE_MS, MAX_DRAFT_LINES, type Draft } from "./user-state";

const draftShape = z.object({
  has_draft: z.boolean(),
  currency: z.string(),
  customer: z.string().nullable(),
  customer_email: z.string().nullable(),
  order_date: z.string().nullable().describe("null means the day it is submitted"),
  items: z.array(z.object({ product: z.string(), quantity: z.number(), unit_price: z.number().nullable() })),
  total: z.number(),
  problems: z.array(z.string()).describe("What still stops the draft from being submitted; empty when it is ready"),
  expires_at: z.string().nullable(),
});

const SUBMITTING =
  "This draft is being submitted, so it cannot be changed. Call submit_draft again to learn the result: the same draft is never saved twice.";

export function registerDraftTools(server: McpServer, who: TenantContext, settingsCache: KVNamespace, events: Queue): void {
  const show = async (draft: Draft | null) => {
    const currency = (await readSettings(who, settingsCache)).settings.currency;
    if (!draft) {
      const empty = { customer: null, customer_email: null, order_date: null, items: [], total: 0, problems: [], expires_at: null };
      const text = "There is no draft order. Start one with add_to_draft.";
      return { content: [{ type: "text" as const, text }], structuredContent: { has_draft: false, currency, ...empty } };
    }
    const now = await who.inCompany((query) => describeDraft(query, who.orgId, draft));
    if (draft.submitting) now.problems.push(SUBMITTING);
    const expires_at = new Date(draft.updated_at + DRAFT_LIFE_MS).toISOString();
    const text = [
      "Draft order, NOT saved as an order yet.",
      `Customer: ${now.customer ? `${now.customer} <${now.customer_email}>` : (now.customer_email ?? "none")}`,
      `Date: ${now.order_date ?? "the day it is submitted"}`,
      ...now.items.map((i) => `- ${i.quantity} x ${i.product} @ ${i.unit_price ?? "no price"}`),
      `Total: ${now.total} ${currency}`,
      now.problems.length ? `Before it can be submitted: ${now.problems.join(" ")}` : "Ready to submit when the user confirms.",
      `The draft is deleted if nobody changes it before ${expires_at}.`,
    ].join("\n");
    return { content: [{ type: "text" as const, text }], structuredContent: { has_draft: true, currency, ...now, expires_at } };
  };

  server.registerTool(
    "add_to_draft",
    {
      description:
        "Start or change the user's draft order. Use it when the user builds an order over several messages ('start a draft for Ayesha', 'add 2 desk lamps', 'make it 5'). Give only what is new; the rest of the draft stays. Each quantity is the TOTAL wanted for that product, not an extra amount: if the draft has 2 and the user wants 3 more, send 5. Quantity 0 takes the product out. This does not create an order: when the user confirms, call submit_draft. Each user has one draft at a time, and it is still there in a new chat.",
      inputSchema: z
        .strictObject({
          customer_email: z.string().trim().min(3).max(200).optional().describe("Email of an existing customer"),
          order_date: z.iso.date().optional().describe("YYYY-MM-DD; leave out for the day it is submitted"),
          items: z
            .array(
              z.strictObject({
                product: z.string().trim().min(1).max(100).describe("Full product name"),
                quantity: z.number().int().min(0).max(1000).describe("Total wanted; 0 takes it out"),
              }),
            )
            .max(MAX_DRAFT_LINES)
            .default([]),
        })
        .refine((c) => c.items.length > 0 || c.customer_email || c.order_date, "Give a customer, a date or at least one product"),
      outputSchema: draftShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    limited(who, async (input) => {
      try {
        const change = await who.inCompany((query) => checkNames(query, who.orgId, input));
        const result = await who.state.changeDraft(change);
        if (result.ok) return await show(result.draft);
        throw new ToolError(
          result.reason === "submitting"
            ? SUBMITTING
            : `A draft can hold ${MAX_DRAFT_LINES} products. Nothing was changed. Take one out, or submit this draft and start another.`,
        );
      } catch (error) {
        return recoverable(error);
      }
    }),
  );

  server.registerTool(
    "view_draft",
    {
      description:
        "Show the user's draft order with today's prices, the total, and anything still missing. Use it before submit_draft, so the user can check the order, and whenever they ask what is in the draft. It changes nothing.",
      inputSchema: z.object({}),
      outputSchema: draftShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => show(await who.state.getDraft()),
  );

  server.registerTool(
    "clear_draft",
    {
      description:
        "Throw away the user's whole draft order. It cannot be brought back, so use it only when the user asks to start again or cancel. To take out one product, use add_to_draft with quantity 0. Saved orders are not touched.",
      inputSchema: z.strictObject({}),
      outputSchema: z.object({ cleared: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    limited(who, async () => {
      const result = await who.state.clearDraft();
      if (result === "submitting") return recoverable(new ToolError(SUBMITTING));
      const text = result === "cleared" ? "The draft was thrown away." : "There was no draft to clear.";
      return { content: [{ type: "text" as const, text }], structuredContent: { cleared: result === "cleared" } };
    }),
  );

  server.registerTool(
    "submit_draft",
    {
      description:
        "Save the user's draft as a real order, then empty the draft. Show the draft with view_draft and get the user's yes first. Prices come from the catalog at this moment. If the answer is lost or an error says the result is not known, call it again: one draft never becomes two orders.",
      inputSchema: z.strictObject({}),
      outputSchema: savedOrderShape,
      // Not idempotent: once a draft is saved it is gone, so a later call has nothing to submit.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(who, async () => {
      const draft = await who.state.startSubmit();
      if (!draft) {
        const text = "There is no draft to submit. If you just submitted one, it was saved: check with list_orders before you start again.";
        return recoverable(new ToolError(text));
      }
      let order;
      try {
        order = await who.inCompany(async (query) => {
          // First: did an earlier submit of this draft already save it?
          const saved = await orderOfDraft(query, who.orgId, draft.id);
          if (saved) return saved;
          const { problems } = await describeDraft(query, who.orgId, draft);
          if (problems.length || !draft.customer_email) {
            throw new ToolError(`Not submitted, the draft is still there. ${problems.join(" ")} Fix it with add_to_draft.`);
          }
          return createOrder(query, who.orgId, {
            customer_email: draft.customer_email,
            order_date: draft.order_date ?? undefined,
            items: draft.items,
            draft_id: draft.id,
          });
        });
      } catch (error) {
        if (error instanceof ToolError) {
          await who.state.finishSubmit(draft.id, false); // surely not saved, so let the user change it
          return recoverable(error);
        }
        // The connection may have died after Neon saved the order. The draft stays locked until a
        // new submit finds out.
        const text = "The database did not answer, so it is not known whether the order was saved. Call submit_draft again: it finds the order or saves it, never twice.";
        return recoverable(new ToolError(text));
      }
      await announce(events, who);
      // Only now, with the order safely in Neon. If this fails, the user still gets the answer, the
      // draft stays locked, and the next submit returns this same order.
      await who.state.finishSubmit(draft.id, true).catch(() => console.error("draft not cleared after submit"));
      return {
        content: [{ type: "text" as const, text: `Order saved, and the draft is empty again.\n${orderText(order)}` }],
        structuredContent: { order },
      };
    }),
  );
}
