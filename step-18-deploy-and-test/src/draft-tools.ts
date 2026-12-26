// A draft order built over several calls. No tool takes a user, company or draft id: the draft is
// the one in the signed-in user's own Durable Object (who.state).
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { confirm, confirmationToken } from "./confirm";
import { ToolError } from "./db";
import { checkNames, describeDraft } from "./draft";
import { announce } from "./event-delivery";
import { limited } from "./rate-limit";
import { recoverable } from "./results";
import { createOrder, orderOfDraft } from "./sales";
import { orderDate, orderText } from "./sales-tools";
import { readSettings } from "./settings";
import { savedOrderShape } from "./shapes";
import type { TenantContext } from "./tenant";
import { asData, plainText } from "./text";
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

const notReady = (problems: string[]) => `Not submitted, the draft is still there. ${problems.join(" ")} Fix it with add_to_draft.`;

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
      asData([
        `Customer: ${now.customer ? `${now.customer} <${now.customer_email}>` : (now.customer_email ?? "none")}`,
        `Date: ${now.order_date ?? "the day it is submitted"}`,
        ...now.items.map((i) => `- ${i.quantity} x ${i.product} @ ${i.unit_price ?? "no price"}`),
        `Total: ${now.total} ${currency}`,
      ].join("\n")),
      now.problems.length ? `Before it can be submitted: ${now.problems.join(" ")}` : "Ready to submit when the user wants it.",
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
          customer_email: plainText(3, 200).optional().describe("Email of an existing customer"),
          order_date: orderDate.optional().describe("YYYY-MM-DD; leave out for the day it is submitted"),
          items: z
            .array(
              z.strictObject({
                product: plainText(1, 100).describe("Full product name"),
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
        "Throw away the user's whole draft order. It cannot be brought back, so use it only when the user asks to start again or cancel. The user is asked to confirm. To take out one product, use add_to_draft with quantity 0. Saved orders are not touched.",
      inputSchema: z.strictObject({ confirmation_token: confirmationToken }),
      outputSchema: z.object({ cleared: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    limited(who, async (input, ctx) => {
      const draft = await who.state.getDraft();
      if (draft && !draft.submitting) {
        const stop = await confirm(who, ctx, {
          tool: "clear_draft", input, shown: [draft.id, draft.updated_at], type: "clear",
          happens: `Throw away your draft order for ${draft.customer_email ?? "no customer yet"}, with ${draft.items.length} product(s): ${draft.items.map((i) => `${i.quantity} x ${i.product}`).join(", ") || "none"}. It cannot be brought back.`,
        });
        if (stop) return stop;
      }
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
        "Save the user's draft as a real order, then empty the draft. Show the draft with view_draft first. The user is asked to confirm, because a saved order cannot be cancelled here. Prices come from the catalog at this moment. If the answer is lost or an error says the result is not known, call it again: one draft never becomes two orders.",
      inputSchema: z.strictObject({ confirmation_token: confirmationToken }),
      outputSchema: savedOrderShape,
      // Not idempotent: once a draft is saved it is gone, so a later call has nothing to submit.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(who, async (input, ctx) => {
      const none = () => recoverable(new ToolError("There is no draft to submit. If you just submitted one, it was saved: check with list_orders before you start again."));
      const asked = await who.state.getDraft();
      if (!asked) return none();
      try {
        // A draft that an earlier submit already saved needs no second yes: nothing new will be written.
        const plan = await who.inCompany(async (query) =>
          (await orderOfDraft(query, who.orgId, asked.id)) ? null : describeDraft(query, who.orgId, asked));
        if (plan) {
          if (plan.problems.length) throw new ToolError(notReady(plan.problems));
          const { currency } = (await readSettings(who, settingsCache)).settings;
          const lines = plan.items.map((i) => `- ${i.quantity} x ${i.product} at ${i.unit_price}`).join("\n");
          const stop = await confirm(who, ctx, {
            tool: "submit_draft", input, shown: [asked.id, asked.updated_at, plan], type: "submit",
            happens: `Save your draft as a real order for ${plan.customer} <${plan.customer_email}>, dated ${plan.order_date ?? "today"}:\n${lines}\nTotal ${plan.total} ${currency}. A saved order cannot be cancelled here.`,
          });
          if (stop) return stop;
        }
      } catch (error) {
        return recoverable(error);
      }
      const draft = await who.state.startSubmit();
      if (!draft) return none();
      if (draft.id !== asked.id || draft.updated_at !== asked.updated_at) {
        await who.state.finishSubmit(draft.id, false);
        return recoverable(new ToolError("The draft changed while it was being confirmed, so it was not submitted. Show it with view_draft, then submit again."));
      }
      let order;
      try {
        order = await who.inCompany(async (query) => {
          // First: did an earlier submit of this draft already save it?
          const saved = await orderOfDraft(query, who.orgId, draft.id);
          if (saved) return saved;
          const { problems } = await describeDraft(query, who.orgId, draft);
          if (problems.length || !draft.customer_email) {
            throw new ToolError(notReady(problems));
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
        content: [{ type: "text" as const, text: `Order saved, and the draft is empty again.\n${asData(orderText(order))}` }],
        structuredContent: { order },
      };
    }),
  );
}
