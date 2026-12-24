// UserState: one Durable Object per user of a company. It holds two small things that must be
// exact: the order the user is still building, and how many writes they made in the last minute.
// Finished orders are business records and live in Neon.
//
// All calls for one user reach the same object. Each method below reads and writes without an
// "await" in between, so two calls that arrive together cannot both act on the old value.
// Everything is in ctx.storage, never in class fields: an idle object is removed from memory,
// and its fields go with it. The storage stays.
//
// This is NOT the old McpAgent pattern (one object per MCP session). /mcp stays stateless, and the
// same draft is there from a new chat or another app, because the name is the person, not the session.
import { DurableObject } from "cloudflare:workers";

export const WRITES_PER_MINUTE = 20;
export const WINDOW_MS = 60_000;
export const DRAFT_LIFE_MS = 24 * 60 * 60 * 1000;
export const MAX_DRAFT_LINES = 20; // the same limit as create_order

export type DraftItem = { product: string; quantity: number };
export type Draft = {
  id: string; // goes into the order, so a repeated submit cannot make a second one
  customer_email: string | null;
  order_date: string | null;
  items: DraftItem[];
  updated_at: number;
  submitting: boolean; // true from the start of a submit until its outcome is known
};
export type DraftChange = { customer_email?: string; order_date?: string; items: DraftItem[] };

export class UserState extends DurableObject {
  // ---- Rate limit ------------------------------------------------------------------------
  // Keeps the time of each allowed write. Counting the last 60 seconds, not "this clock minute",
  // means nobody gets 40 writes by starting just before the minute changes.
  async countWrite(): Promise<{ allowed: true } | { allowed: false; retry_at: number }> {
    const now = Date.now();
    const writes = this.recentWrites(now);
    // Refused calls are not counted, so retrying too early does not push the wait further away.
    if (writes.length >= WRITES_PER_MINUTE) return { allowed: false, retry_at: writes[0] + WINDOW_MS };
    this.ctx.storage.kv.put("writes", [...writes, now]);
    // Someone who never makes a draft must not leave an object behind for ever either.
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now + DRAFT_LIFE_MS);
    return { allowed: true };
  }

  private recentWrites(now: number): number[] {
    return (this.ctx.storage.kv.get<number[]>("writes") ?? []).filter((at) => at > now - WINDOW_MS);
  }

  // ---- Draft order -----------------------------------------------------------------------
  async getDraft(): Promise<Draft | null> {
    return this.ctx.storage.kv.get<Draft>("draft") ?? null;
  }

  // Each item SETS that product's quantity (0 takes it out), so a repeated call changes nothing.
  async changeDraft(change: DraftChange): Promise<{ ok: true; draft: Draft } | { ok: false; reason: "submitting" | "too_many" }> {
    const now = Date.now();
    const old = this.ctx.storage.kv.get<Draft>("draft");
    if (old?.submitting) return { ok: false, reason: "submitting" };
    const items = new Map((old?.items ?? []).map((i) => [i.product, i.quantity]));
    for (const { product, quantity } of change.items) {
      if (quantity === 0) items.delete(product);
      else items.set(product, quantity);
    }
    if (items.size > MAX_DRAFT_LINES) return { ok: false, reason: "too_many" };
    const draft: Draft = {
      id: old?.id ?? crypto.randomUUID(),
      customer_email: change.customer_email ?? old?.customer_email ?? null,
      order_date: change.order_date ?? old?.order_date ?? null,
      items: [...items].map(([product, quantity]) => ({ product, quantity })),
      updated_at: now,
      submitting: false,
    };
    this.ctx.storage.kv.put("draft", draft);
    await this.ctx.storage.setAlarm(now + DRAFT_LIFE_MS); // replaces the earlier alarm
    return { ok: true, draft };
  }

  async clearDraft(): Promise<"cleared" | "none" | "submitting"> {
    const draft = this.ctx.storage.kv.get<Draft>("draft");
    if (!draft) return "none";
    if (draft.submitting) return "submitting";
    this.ctx.storage.kv.delete("draft");
    return "cleared";
  }

  // Submitting has three moments: lock the draft, save the order in Neon (the Worker does that,
  // this object never waits for it), then finish. The lock keeps a late add_to_draft from being
  // wiped by the finish. A second submit is allowed: it carries the same id, so Neon keeps one order.
  async startSubmit(): Promise<Draft | null> {
    const draft = this.ctx.storage.kv.get<Draft>("draft");
    if (!draft) return null;
    const locked = { ...draft, submitting: true };
    this.ctx.storage.kv.put("draft", locked);
    return locked;
  }

  // saved: the order exists, so the draft goes. Not saved: unlock it, so the user can fix it.
  // The id check protects a new draft from the late finish of an old one.
  async finishSubmit(id: string, saved: boolean): Promise<void> {
    const draft = this.ctx.storage.kv.get<Draft>("draft");
    if (draft?.id !== id) return;
    if (saved) this.ctx.storage.kv.delete("draft");
    else this.ctx.storage.kv.put("draft", { ...draft, submitting: false });
  }

  // ---- Clean-up --------------------------------------------------------------------------
  // The runtime wakes the object for its alarm, even when no request has come for hours. An alarm
  // can run more than once, so it checks what is really due instead of trusting that it was called.
  async alarm(): Promise<void> {
    const now = Date.now();
    const draft = this.ctx.storage.kv.get<Draft>("draft");
    if (draft && draft.updated_at + DRAFT_LIFE_MS > now) {
      await this.ctx.storage.setAlarm(draft.updated_at + DRAFT_LIFE_MS);
      return;
    }
    this.ctx.storage.kv.delete("draft");
    if (this.recentWrites(now).length > 0) await this.ctx.storage.setAlarm(now + WINDOW_MS);
    else await this.ctx.storage.deleteAll(); // nothing stored = the object no longer exists
  }
}
