// UserState: one Durable Object per user of a company. It holds three small things that must be exact: the
// purchase order the user is still building, how many calls they made in the last minute, and which confirmations
// they already used. Finished orders are business records and live in Neon.
//
// All calls for one user reach the same object. Each method below reads and writes without an
// "await" in between, so two calls that arrive together cannot both act on the old value.
// Everything is in ctx.storage, never in class fields: an idle object is removed from memory,
// and its fields go with it. The storage stays.
//
// This is NOT the old McpAgent pattern (one object per MCP session). /mcp stays stateless, and the
// same draft is there from a new chat or another app, because the name is the person, not the session.
import { DurableObject } from "cloudflare:workers";

// How many calls of each kind one person may make in a minute.
export type CallKind = "writes" | "reads";
export const LIMITS: Record<CallKind, number> = { writes: 20, reads: 120 };
export const WRITES_PER_MINUTE = LIMITS.writes;
export const WINDOW_MS = 60_000;
export const DRAFT_LIFE_MS = 24 * 60 * 60 * 1000;
export const MAX_DRAFT_LINES = 50; // the most lines an order can have

export type DraftItem = { sku: string; quantity: number };
export type Draft = {
  id: string; // goes into the order, so a repeated submit cannot make a second one
  supplier: string | null;
  expected_date: string | null;
  note: string | null;
  items: DraftItem[];
  updated_at: number;
  submitting: boolean; // true from the start of a submit until its outcome is known
};
export type DraftChange = { supplier?: string; expected_date?: string; note?: string; items: DraftItem[] };

export class UserState extends DurableObject {
  // ---- Rate limit ------------------------------------------------------------------------
  // Keeps the time of each allowed call. Counting the last 60 seconds, not "this clock minute",
  // means nobody gets 40 writes by starting just before the minute changes.
  async countCall(kind: CallKind): Promise<{ allowed: true } | { allowed: false; retry_at: number }> {
    const now = Date.now();
    const calls = this.recent(kind, now);
    // Refused calls are not counted, so retrying too early does not push the wait further away.
    if (calls.length >= LIMITS[kind]) return { allowed: false, retry_at: calls[0] + WINDOW_MS };
    this.ctx.storage.kv.put(kind, [...calls, now]);
    await this.wakeLater(now + DRAFT_LIFE_MS);
    return { allowed: true };
  }
  async countWrite() {
    return this.countCall("writes");
  }

  private recent(kind: CallKind, now: number): number[] {
    return (this.ctx.storage.kv.get<number[]>(kind) ?? []).filter((at) => at > now - WINDOW_MS);
  }

  // Someone who never makes a draft must not leave an object behind for ever either.
  private async wakeLater(at: number): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(at);
  }

  // ---- Confirmations ---------------------------------------------------------------------
  // true the first time only. Two calls with the same confirmation cannot both get true, because all calls
  // for one person reach this one object, and nothing is awaited between the check and the note.
  async useOnce(id: string, until: number): Promise<boolean> {
    const key = `once:${id}`;
    if (this.ctx.storage.kv.get<number>(key) !== undefined) return false;
    this.ctx.storage.kv.put(key, until);
    await this.wakeLater(until);
    return true;
  }
  async forgetOnce(id: string): Promise<void> {
    this.ctx.storage.kv.delete(`once:${id}`);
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
    const items = new Map((old?.items ?? []).map((i) => [i.sku, i.quantity]));
    for (const { sku, quantity } of change.items) {
      if (quantity === 0) items.delete(sku);
      else items.set(sku, quantity);
    }
    if (items.size > MAX_DRAFT_LINES) return { ok: false, reason: "too_many" };
    const draft: Draft = {
      id: old?.id ?? crypto.randomUUID(),
      supplier: change.supplier ?? old?.supplier ?? null,
      expected_date: change.expected_date ?? old?.expected_date ?? null,
      note: change.note ?? old?.note ?? null,
      items: [...items].map(([sku, quantity]) => ({ sku, quantity })),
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
    const { kv } = this.ctx.storage;
    const due: number[] = []; // when each thing that stays has to be looked at again
    const draft = kv.get<Draft>("draft");
    if (draft && draft.updated_at + DRAFT_LIFE_MS > now) due.push(draft.updated_at + DRAFT_LIFE_MS);
    else kv.delete("draft");
    // A used confirmation can be forgotten only after it has expired.
    for (const [key, until] of [...kv.list<number>({ prefix: "once:" })]) {
      if (until > now) due.push(until);
      else kv.delete(key);
    }
    const kinds = Object.keys(LIMITS) as CallKind[];
    if (due.length === 0 && kinds.some((kind) => this.recent(kind, now).length > 0)) due.push(now + WINDOW_MS);
    if (due.length > 0) await this.ctx.storage.setAlarm(Math.min(...due));
    else await this.ctx.storage.deleteAll(); // nothing stored = the object no longer exists
  }
}
