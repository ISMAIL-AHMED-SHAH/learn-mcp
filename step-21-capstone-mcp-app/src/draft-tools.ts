// A draft order built over several calls. No tool takes a user, company or draft id: the draft is
// the one in the signed-in user's own Durable Object (who.state).
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { confirm, confirmationToken } from "./confirm";
import { ToolError } from "./db";
import { checkNames, draftLines, draftView, planOfDraft, SUBMITTING } from "./draft";
import { itemInput, supplierInput } from "./order-tools";
import { createOrder, orderOfDraft, planOrder } from "./orders";
import { limited } from "./rate-limit";
import { recoverable } from "./results";
import { settingsOf } from "./settings";
import { draftShape, ORDER_STATUS } from "./shapes";
import { day } from "./stock-tools";
import type { TenantContext } from "./tenant";
import { asData, plainText } from "./text";
import { MAX_DRAFT_LINES, type Draft } from "./user-state";

export function registerDraftTools(server: McpServer, who: TenantContext): void {
  const show = async (draft: Draft | null) => {
    const now = await who.inCompany(async (query) => draftView(query, who.orgId, draft, (await settingsOf(query, who.orgId)).currency));
    if (!now.has_draft) return { content: [{ type: "text" as const, text: "There is no draft order. Start one with add_to_draft." }], structuredContent: now };
    const text = [
      "Draft order, NOT saved as an order yet.",
      asData([...draftLines(now), ...now.problems.map((p) => `Before it can be submitted: ${p}`), ...now.warnings.map((w) => `Tell the user: ${w}`)].join("\n")),
      now.problems.length ? "It is not ready." : "Ready to submit when the user wants it.",
      `The draft is deleted if nobody changes it before ${now.expires_at}.`,
    ].join("\n");
    return { content: [{ type: "text" as const, text }], structuredContent: now };
  };

  server.registerTool(
    "add_to_draft",
    {
      description:
        "Start or change the user's draft purchase order. Use it when the user builds an order over several messages ('add 20 cartons of milk', 'make it 30', 'from Lucky Traders'). Give only what is new; the rest stays. Each quantity is the TOTAL wanted for that product, not an extra amount: if the draft has 20 and the user wants 10 more, send 30. Quantity 0 takes the product out. " +
        "Without a supplier, the first product's preferred supplier is used: tell the user which one. This does not order anything: when the user is ready, call submit_draft. Each user has one draft, and it is still there in a new chat.",
      inputSchema: z
        .strictObject({
          supplier: supplierInput.optional(),
          expected_date: day.optional().describe("Only if the user wants it on a certain day, YYYY-MM-DD"),
          note: plainText(0, 500).optional().describe("A note for the colleagues, only if the user gave one"),
          items: z.array(itemInput(0)).max(MAX_DRAFT_LINES).default([]),
        })
        .refine((c) => c.items.length > 0 || c.supplier || c.expected_date || c.note !== undefined, "Give a supplier, a date, a note or at least one product"),
      outputSchema: draftShape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    limited(who, async (input) => {
      try {
        const old = await who.state.getDraft();
        const change = await who.inCompany((query) => checkNames(query, who.orgId, input, old));
        const result = await who.state.changeDraft(change);
        if (result.ok) return await show(result.draft);
        throw new ToolError(result.reason === "submitting" ? SUBMITTING : `A draft can hold ${MAX_DRAFT_LINES} products. Nothing was changed. Submit this draft, then start another.`);
      } catch (error) {
        return recoverable(error);
      }
    }),
  );

  server.registerTool(
    "view_draft",
    {
      description: "Show the user's draft purchase order with today's costs, the total, whether it will need a manager's approval, and anything still missing. Use it before submit_draft, so the user can check it. It changes nothing.",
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
        "Throw away the user's whole draft order. It cannot be brought back, so use it only when the user asks to start again. The user is asked to confirm. To take out one product, use add_to_draft with quantity 0. Saved orders are not touched.",
      inputSchema: z.strictObject({ confirmation_token: confirmationToken }),
      outputSchema: z.object({ cleared: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    limited(who, async (input, ctx) => {
      const draft = await who.state.getDraft();
      if (draft && !draft.submitting) {
        const stop = await confirm(who, ctx, {
          tool: "clear_draft", input, shown: [draft.id, draft.updated_at], type: "clear",
          happens: `Throw away your draft order to ${draft.supplier ?? "no supplier yet"}: ${draft.items.map((i) => `${i.quantity} x ${i.sku}`).join(", ") || "no products"}. It cannot be brought back.`,
        });
        if (stop) return stop;
      }
      const result = await who.state.clearDraft();
      if (result === "submitting") return recoverable(new ToolError(SUBMITTING));
      return { content: [{ type: "text" as const, text: result === "cleared" ? "The draft was thrown away." : "There was no draft to clear." }], structuredContent: { cleared: result === "cleared" } };
    }),
  );

  server.registerTool(
    "submit_draft",
    {
      description:
        "Save the user's draft as a purchase order, then empty the draft. The user is asked to confirm. At or below the company's limit the order is approved at once; above it, it waits for a manager. The server decides that, and nobody can skip it. Nothing is sent to the supplier. If the answer is lost or says that the result is not known, call it again: one draft never becomes two orders.",
      inputSchema: z.strictObject({ confirmation_token: confirmationToken }),
      outputSchema: z.object({ order_no: z.number(), status: z.enum(ORDER_STATUS), total: z.number() }),
      // Not idempotent: once a draft is saved it is gone, so a later call has nothing to submit.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    limited(who, async (input, ctx) => {
      const none = () => recoverable(new ToolError("There is no draft to submit. If you just submitted one, it was saved: check with list_purchase_orders before you start again."));
      const asked = await who.state.getDraft();
      if (!asked) return none();
      try {
        // A draft that an earlier submit already saved needs no second yes: nothing new will be written.
        const plan = await who.inCompany(async (query) => ((await orderOfDraft(query, who.orgId, asked.id)) ? null : planOrder(query, who.orgId, planOfDraft(asked))));
        if (plan) {
          if (plan.problems.length) throw new ToolError(`Not submitted, the draft is still there. ${plan.problems.join(" ")} Fix it with add_to_draft.`);
          const lines = plan.lines.map((l) => `- ${l.quantity} ${l.unit} ${l.product} at ${l.unit_cost}`).join("\n");
          const stop = await confirm(who, ctx, {
            tool: "submit_draft", input, shown: [asked.id, asked.updated_at, plan], type: "submit",
            happens:
              `Save this purchase order to ${plan.supplier?.name}:\n${lines}\nTotal ${plan.total} ${plan.currency}. ` +
              `${plan.needs_approval ? `It is above the limit of ${plan.approval_limit}, so it will WAIT for a manager.` : "It is not above the limit, so it is approved at once."} ${plan.warnings.join(" ")}`,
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
      let saved: { order_no: number; status: (typeof ORDER_STATUS)[number]; total: number };
      try {
        saved = await who.inCompany(async (query) => {
          const order_no = (await orderOfDraft(query, who.orgId, draft.id)) ?? (await createOrder(query, who, { ...planOfDraft(draft), draft_id: draft.id }));
          const [row] = await query(
            "select status, (select sum(quantity * unit_cost) from public.purchase_order_lines l where l.org_id = o.org_id and l.order_no = o.order_no)::float8 as total from public.purchase_orders o where org_id = $1 and order_no = $2",
            [who.orgId, order_no]);
          return { order_no, ...(row as { status: (typeof ORDER_STATUS)[number]; total: number }) };
        });
      } catch (error) {
        if (error instanceof ToolError) {
          await who.state.finishSubmit(draft.id, false); // surely not saved, so let the user change it
          return recoverable(error);
        }
        // The connection may have died after Neon saved the order. The draft stays locked until a new submit finds out.
        return recoverable(new ToolError("The database did not answer, so it is not known whether the order was saved. Call submit_draft again: it finds the order or saves it, never twice."));
      }
      // Only now, with the order safely in Neon. If this fails, the user still gets the answer, the draft stays
      // locked, and the next submit returns this same order.
      await who.state.finishSubmit(draft.id, true).catch(() => console.error("draft not cleared after submit"));
      const next = saved.status === "waiting_approval" ? "It WAITS for a manager's approval." : "It is approved. Show it with show_purchase_order to get the text for the supplier.";
      return { content: [{ type: "text" as const, text: `Saved as order #${saved.order_no}, total ${saved.total}. ${next} The draft is empty again.` }], structuredContent: saved };
    }),
  );
}
