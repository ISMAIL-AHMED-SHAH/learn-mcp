// MCP Events (the extension io.modelcontextprotocol/events): the standard way for an app to hear that
// something happened. The SDK has no server side for it yet, so the methods are written here.
//
//   events/list         which events exist, what they carry, how they can be delivered
//   events/poll         POLL: "anything new since here?" Nothing is stored for it: the app keeps its place
//   events/subscribe    WEBHOOK: "POST them to this address". Also refreshes, before it runs out
//   events/unsubscribe  stop
//
// The third way, PUSH (events/stream), holds a connection open for each subscription. It is left out, as the
// extension allows: see EVENTS.md.
import { ProtocolError, ProtocolErrorCode, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { audit } from "./audit";
import { queueDeliveries } from "./event-delivery";
import { decodePosition, encodePosition, EVENT_NAMES, EVENT_TYPES, eventsAfter, isEventName, lastSeq, type EventName } from "./events";
import { gateMethod } from "./gate";
import { envelopeOf, type TenantContext } from "./tenant";
import { clean } from "./text";
import { MAX_SUBSCRIPTIONS, WRITES_PER_MINUTE } from "./user-state";
import { askEndpoint, checkAddress, isSecret, publicHost } from "./webhook";

export const EVENTS = "io.modelcontextprotocol/events";
// The extension's own error numbers.
export const NOT_FOUND = -32023;
export const RESOURCE_EXHAUSTED = -32025;
export const UNSUPPORTED = -32026;
export const CALLBACK_FAILED = -32027;

const NEXT_POLL_MS = 30_000;
const MAX_EVENTS = 50;
const MAX_REPLAY = 100;
const MIN_TTL_MS = 5 * 60 * 1000;
export const MAX_TTL_MS = 24 * 60 * 60 * 1000;

const invalid = (message: string) => new ProtocolError(ProtocolErrorCode.InvalidParams, message);

// Neither event takes arguments. There is no "company" to choose: it is always the one in the token.
const NO_ARGUMENTS = { type: "object" as const, properties: {}, additionalProperties: false };
const common = { name: z.string().max(100), arguments: z.record(z.string(), z.unknown()).optional() };
const position = { cursor: z.string().max(200).nullish(), maxAgeMs: z.number().int().min(0).optional() };
const pollParams = z.object({ ...common, ...position, maxEvents: z.number().int().min(1).optional() });
const subscribeParams = z.object({
  ...common, ...position,
  delivery: z.object({ mode: z.string().max(50), url: z.string().max(2000), secret: z.string().max(200) }),
  ttlMs: z.number().int().min(1).nullish(),
});
const unsubscribeParams = z.object({ ...common, delivery: z.object({ url: z.string().max(2000) }) });

function checkEvent(name: string, args: Record<string, unknown> = {}): EventName {
  if (!isEventName(name)) throw new ProtocolError(NOT_FOUND, "NotFound", { kind: "event" });
  if (Object.keys(args).length > 0) throw invalid(`${name} takes no arguments`);
  return name;
}

// Checked before the database is asked: null means "from now".
function readCursor(cursor: string | null | undefined): number | null {
  if (cursor === null || cursor === undefined) return null;
  const after = decodePosition(cursor);
  if (after === null) throw invalid("That cursor is not valid");
  return after;
}
// From where to read. A place beyond the newest event cannot be ours, so it starts again from now.
function startOf(after: number | null, head: number): { after: number; lost: boolean } {
  if (after === null) return { after: head, lost: false };
  return after > head ? { after: head, lost: true } : { after, lost: false };
}
const notBefore = (maxAgeMs: number | undefined) => (maxAgeMs === undefined ? null : new Date(Math.max(0, Date.now() - maxAgeMs)));

// The same person, company, address and event always give the same ID. It only names the subscription. Knowing
// it allows nothing.
async function subscriptionId(who: TenantContext, url: string, name: EventName): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([who.orgId, who.userId, url, name])));
  return `sub_${[...new Uint8Array(bytes).slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function registerEvents(server: McpServer, who: TenantContext, queue: Queue): void {
  const mcp = server.server;
  // ChatGPT looks for "events" directly under capabilities, and the extension puts it under "extensions".
  // The SDK's type knows only the second.
  mcp.registerCapabilities({ extensions: { [EVENTS]: {} }, events: {} } as Parameters<typeof mcp.registerCapabilities>[0]);

  mcp.setRequestHandler("events/list", { params: z.object({ cursor: z.string().optional() }).optional() }, async () => ({
    events: EVENT_NAMES.map((name) => {
      const { title, description, payload } = EVENT_TYPES[name];
      return { name, title, description, delivery: ["webhook", "poll"], inputSchema: NO_ARGUMENTS, payloadSchema: z.toJSONSchema(payload) };
    }),
  }));

  // Whoever polls was checked a moment ago like any other caller: a removed member gets a 403 before this.
  mcp.setRequestHandler(
    "events/poll",
    { params: pollParams },
    gateMethod(who, "events/poll", { scope: "sales:read", kind: "reads" }, async (params: z.infer<typeof pollParams>) => {
      const name = checkEvent(params.name, params.arguments);
      const from = readCursor(params.cursor);
      const limit = Math.min(params.maxEvents ?? MAX_EVENTS, MAX_EVENTS);
      return who.inCompany(async (query) => {
        const head = await lastSeq(query, who.orgId);
        const { after, lost } = startOf(from, head);
        const range = { after, upTo: head };
        const found = await eventsAfter(query, who.orgId, name, { ...range, notBefore: notBefore(params.maxAgeMs) }, limit + 1);
        // Tell the app if maxAgeMs made it miss something.
        const [oldest] = params.maxAgeMs === undefined ? [] : await eventsAfter(query, who.orgId, name, { ...range, notBefore: null }, 1);
        const events = found.slice(0, limit);
        const hasMore = found.length > limit;
        return {
          events: events.map((e) => ({ eventId: e.id, name: e.name, timestamp: e.occurred_at, data: clean(e.data) })),
          // With nothing more to read the place is the newest event of any kind, so it moves on in quiet times too.
          cursor: encodePosition(hasMore ? events[events.length - 1].seq : head),
          truncated: lost || (oldest !== undefined && oldest.id !== events[0]?.id),
          hasMore,
          nextPollMs: NEXT_POLL_MS,
        };
      });
    }),
  );

  mcp.setRequestHandler(
    "events/subscribe",
    { params: subscribeParams },
    // A new address counts as a write, below. Everything else about a subscription counts as a read.
    gateMethod(who, "events/subscribe", { scope: "sales:read", kind: "reads" }, async (params: z.infer<typeof subscribeParams>) => {
      const startedAt = Date.now();
      const name = checkEvent(params.name, params.arguments);
      const from = readCursor(params.cursor);
      const { mode, url, secret } = params.delivery;
      if (mode !== "webhook") throw new ProtocolError(UNSUPPORTED, "Unsupported", { feature: "deliveryMode", value: mode.slice(0, 50) });
      const problem = checkAddress(url);
      if (problem) throw invalid(problem);
      if (!isSecret(secret)) throw invalid("delivery.secret must be whsec_ followed by the base64 of 24 to 64 bytes");

      const id = await subscriptionId(who, url, name);
      const known = await who.state.subscriptionInfo(id, url);
      const tooMany = () => new ProtocolError(RESOURCE_EXHAUSTED, "ResourceExhausted", { limit: "subscriptions", max: MAX_SUBSCRIPTIONS });
      if (known.full) throw tooMany();
      if (!known.urlConfirmed) {
        // Every new address costs a request to a stranger, so it counts as one of the person's writes per minute.
        const count = await who.state.countWrite();
        if (!count.allowed) throw new ProtocolError(RESOURCE_EXHAUSTED, "ResourceExhausted", { limit: "writes_per_minute", max: WRITES_PER_MINUTE });
        // If the DNS does not answer, askEndpoint() below reports it as an address that cannot be reached.
        if (!(await publicHost(url).catch(() => true))) throw invalid("The callback URL must lead to a public address");
        const reason = await askEndpoint({ subscriptionId: id, url, secrets: [secret] });
        if (reason) throw new ProtocolError(CALLBACK_FAILED, "CallbackEndpointError", { reason });
      }

      // The place to start from. A subscription that is still alive ignores it and simply goes on.
      const { start, truncated } = await who.inCompany(async (query) => {
        const head = await lastSeq(query, who.orgId);
        const { after, lost } = startOf(from, head);
        if (known.exists || after === head) return { start: after, truncated: lost };
        const all = await eventsAfter(query, who.orgId, name, { after, upTo: head, notBefore: null }, MAX_REPLAY + 1);
        const oldestAllowed = notBefore(params.maxAgeMs)?.toISOString() ?? "";
        const wanted = all.filter((e) => e.occurred_at >= oldestAllowed);
        // Too much to send again: start from now and say so. The app can read the rest with a tool.
        if (all.length > MAX_REPLAY) return { start: head, truncated: true };
        return wanted.length === all.length ? { start: after, truncated: lost } : { start: wanted[0] ? wanted[0].seq - 1 : head, truncated: true };
      });

      // Never "for ever", also not when it is asked for: an app that is gone stops refreshing, and then this ends.
      const ttl = Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, params.ttlMs ?? MAX_TTL_MS));
      const expires_at = Date.now() + ttl;
      const made = await who.state.subscribe({ id, name, url, secret, expires_at, position: start });
      if (!made.ok) throw tooMany();

      // Events between that place and this moment: the ones asked for again, and any that was published while
      // the endpoint was being asked, when this subscription did not exist yet.
      const missed = await who.inCompany(async (query) =>
        eventsAfter(query, who.orgId, name, { after: made.subscription.position, upTo: await lastSeq(query, who.orgId), notBefore: null }, MAX_REPLAY));
      if (missed.length > 0) await queueDeliveries(queue, envelopeOf(who), await who.state.noteEvents(missed.map((e) => ({ id: e.id, seq: e.seq, name: e.name }))));
      console.log(JSON.stringify({ org: who.orgId, event: "event_subscribed", name, subscriptionId: id, refresh: known.exists, replayed: missed.length, requestId: who.requestId }));

      if (!known.exists) await audit(who, "events/subscribe", "ok", startedAt);

      const { last_delivery_at, last_error, failed_since } = made.subscription;
      return {
        id,
        refreshBefore: new Date(expires_at).toISOString(),
        cursor: encodePosition(made.safe),
        truncated,
        ...(known.exists
          ? {
              deliveryStatus: {
                active: true, lastError: last_error,
                lastDeliveryAt: last_delivery_at === null ? null : new Date(last_delivery_at).toISOString(),
                ...(failed_since === null ? {} : { failedSince: new Date(failed_since).toISOString() }),
              },
            }
          : {}),
      };
    }),
  );

  mcp.setRequestHandler(
    "events/unsubscribe",
    { params: unsubscribeParams },
    gateMethod(who, "events/unsubscribe", { scope: "sales:read", kind: "writes" }, async (params: z.infer<typeof unsubscribeParams>) => {
      const name = checkEvent(params.name, params.arguments);
      // The ID is made from the caller's own company and user, so nobody can end somebody else's.
      const id = await subscriptionId(who, params.delivery.url, name);
      if (!(await who.state.unsubscribe(id))) throw new ProtocolError(NOT_FOUND, "NotFound", { kind: "subscription" });
      console.log(JSON.stringify({ org: who.orgId, event: "event_unsubscribed", name, subscriptionId: id, requestId: who.requestId }));
      return {};
    }),
  );
}
