// UserState: one Durable Object per user of a company. It holds three small things that must be
// exact: the order the user is still building, how many calls they made in the last minute (and which
// confirmations they used), and which events their apps subscribed to, with what was already delivered to each.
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
import type { Target, WebhookError } from "./webhook";

// How many calls of each kind one person may make in a minute. A search also runs an AI model.
export type CallKind = "writes" | "reads" | "searches";
export const LIMITS: Record<CallKind, number> = { writes: 20, reads: 120, searches: 30 };
export const WRITES_PER_MINUTE = LIMITS.writes;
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

// ---- Event subscriptions (src/events-extension.ts makes them, src/event-delivery.ts uses them) ----
export const MAX_SUBSCRIPTIONS = 10;
export const SECRET_OVERLAP_MS = 10 * 60 * 1000;

type Pending = { event_id: string; seq: number; message_id: string };
export type Subscription = {
  id: string;
  name: string;
  url: string;
  secret: string;
  old_secret: { value: string; until: number } | null; // still signs for a while after a change of secret
  expires_at: number;
  position: number; // every event up to here was looked at: it is delivered, pending or not for this subscription
  pending: Pending[];
  last_delivery_at: number | null;
  last_error: WebhookError | null;
  failed_since: number | null;
};
export type NewSubscription = Pick<Subscription, "id" | "name" | "url" | "secret" | "expires_at" | "position">;
export type Delivery = { subscription_id: string; event_id: string };
export type DeliveryJob = { target: Target; message_id: string; position: number };

// Where an app may safely continue: everything up to here has arrived or was given up.
const safePosition = (s: Subscription) => Math.min(s.position, ...s.pending.map((p) => p.seq - 1));
const targetOf = (s: Subscription, now: number): Target => ({
  subscriptionId: s.id, url: s.url, secrets: s.old_secret && s.old_secret.until > now ? [s.secret, s.old_secret.value] : [s.secret],
});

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

  // ---- Event subscriptions ---------------------------------------------------------------
  // An expired subscription is dead at once, even if the alarm has not removed it yet.
  private live(now = Date.now()): Subscription[] {
    return [...this.ctx.storage.kv.list<Subscription>({ prefix: "sub:" })].map(([, s]) => s).filter((s) => s.expires_at > now);
  }
  private save(s: Subscription): void {
    this.ctx.storage.kv.put(`sub:${s.id}`, s);
  }

  async subscriptionInfo(id: string, url: string): Promise<{ exists: boolean; urlConfirmed: boolean; full: boolean }> {
    const all = this.live();
    const exists = all.some((s) => s.id === id);
    return { exists, urlConfirmed: all.some((s) => s.url === url), full: !exists && all.length >= MAX_SUBSCRIPTIONS };
  }

  // The same id again is a refresh: new end, perhaps a new secret, and the position stays where it is.
  async subscribe(wanted: NewSubscription): Promise<{ ok: true; subscription: Subscription; safe: number } | { ok: false }> {
    const now = Date.now();
    const all = this.live(now);
    const old = all.find((s) => s.id === wanted.id);
    if (!old && all.length >= MAX_SUBSCRIPTIONS) return { ok: false };
    const subscription: Subscription = old
      ? {
          ...old,
          secret: wanted.secret,
          expires_at: wanted.expires_at,
          old_secret: old.secret === wanted.secret ? old.old_secret : { value: old.secret, until: now + SECRET_OVERLAP_MS },
        }
      : { ...wanted, old_secret: null, pending: [], last_delivery_at: null, last_error: null, failed_since: null };
    this.save(subscription);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(wanted.expires_at);
    return { ok: true, subscription, safe: safePosition(subscription) };
  }

  async unsubscribe(id: string): Promise<boolean> {
    const found = this.live().some((s) => s.id === id);
    this.ctx.storage.kv.delete(`sub:${id}`);
    return found;
  }

  // Told about events, oldest first, perhaps for the second time. Answers what still has to be sent. An event
  // that was already delivered is neither new (its number is not above the position) nor pending, so a
  // repeated message sends nothing.
  async noteEvents(events: { id: string; seq: number; name: string }[]): Promise<Delivery[]> {
    const deliveries: Delivery[] = [];
    for (const s of this.live()) {
      const fresh = events.filter((e) => e.seq > s.position && e.name === s.name);
      s.pending.push(...fresh.map((e) => ({ event_id: e.id, seq: e.seq, message_id: `msg_${crypto.randomUUID()}` })));
      s.position = Math.max(s.position, ...events.map((e) => e.seq));
      this.save(s);
      for (const p of s.pending) {
        if (events.some((e) => e.id === p.event_id)) deliveries.push({ subscription_id: s.id, event_id: p.event_id });
      }
    }
    return deliveries;
  }

  // null: nothing to send, because it was delivered or given up, or the subscription is gone.
  async deliveryJob({ subscription_id, event_id }: Delivery): Promise<DeliveryJob | null> {
    const now = Date.now();
    const s = this.live(now).find((one) => one.id === subscription_id);
    const mine = s?.pending.find((p) => p.event_id === event_id);
    if (!s || !mine) return null;
    // The position to continue from once THIS event has arrived. It stays below any older event still on its way.
    const older = s.pending.filter((p) => p.seq < mine.seq).map((p) => p.seq - 1);
    return { target: targetOf(s, now), message_id: mine.message_id, position: Math.min(mine.seq, ...older) };
  }

  async deliveryDone({ subscription_id, event_id }: Delivery, error: WebhookError | null, over: boolean): Promise<void> {
    const now = Date.now();
    const s = this.live(now).find((one) => one.id === subscription_id);
    if (!s) return;
    if (over) s.pending = s.pending.filter((p) => p.event_id !== event_id);
    if (error) this.save({ ...s, last_error: error, failed_since: s.failed_since ?? now });
    else this.save({ ...s, last_error: null, failed_since: null, last_delivery_at: now });
  }

  // For a person who is no longer in the company. Returns whom to tell.
  async endSubscriptions(): Promise<Target[]> {
    const all = this.live();
    for (const s of all) this.ctx.storage.kv.delete(`sub:${s.id}`);
    return all.map((s) => targetOf(s, Date.now()));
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
    for (const [key, s] of [...kv.list<Subscription>({ prefix: "sub:" })]) {
      if (s.expires_at > now) due.push(s.expires_at);
      else kv.delete(key);
    }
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
