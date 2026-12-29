// How a saved event reaches the people who asked for it. Cloudflare calls consumeEvents() with two kinds of
// messages, and neither holds any business data, only IDs:
//
//   publish  "company X has new events"             -> finds the subscribers, sends one deliver message each
//   deliver  "event E, for subscription S of user U" -> one signed POST to one address
//
// A queue may bring a message twice, and a step may stop half way. Both are harmless: the subscriber's own
// Durable Object knows which events are still to be sent, and every copy carries the same IDs.
import { z } from "zod";
import type { DbEnv } from "./db";
import { encodePosition, eventById, markPublished, unpublishedEvents } from "./events";
import { memberIds } from "./identity";
import { queueKind } from "./environments";
import { companyOfEnvelope, envelopeOf, parseEnvelope, recheckEnvelope, userStateOf, type TenantEnvelope } from "./tenant";
import { errorType, inBackgroundSpan, inSpan } from "./trace";
import type { Delivery } from "./user-state";
import { post } from "./webhook";

type DeliveryEnv = DbEnv & { AUTH_DB: D1Database; EVENTS: Queue; USER_STATE: DurableObjectNamespace };

const PUBLISH_AT_ONCE = 50;
const MAX_TRIES = 5; // the first one and the 4 retries in cloudflare.config.ts
export const eventRetryDelay = (attempts: number) => 10 * 3 ** (attempts - 1);

// Work that the clock started has no person behind it. It uses this name, which is no user of any company,
// and it may do one thing: ask for a company's saved events to be published.
export const SWEEPER = "service-outbox-sweeper";

const bodyShape = z.discriminatedUnion("type", [
  z.object({ type: z.literal("publish"), tenant: z.unknown() }),
  z.object({ type: z.literal("deliver"), tenant: z.unknown(), subscription_id: z.string().max(100), event_id: z.uuid() }),
]);
type Body = z.infer<typeof bodyShape>;
type Job<T extends Body["type"]> = Extract<Body, { type: T }> & { envelope: TenantEnvelope };

const asBatch = (bodies: Body[]) => bodies.map((body) => ({ body }));

// Called by a tool AFTER its change was saved. The change is done whatever happens here, so a failure is
// only logged: the event is safe in the outbox, and the next event or the hourly check sends it.
export async function announce(queue: Queue, from: TenantEnvelope): Promise<void> {
  try {
    await inSpan("queue send event", {}, () => queue.send({ type: "publish", tenant: envelopeOf(from) } satisfies Body));
  } catch {
    console.error(JSON.stringify({ org: from.orgId, event: "events_not_announced", requestId: from.requestId }));
  }
}

// Sends one deliver message for each. The envelope names the SUBSCRIBER: it is their right that counts.
export async function queueDeliveries(queue: Queue, to: TenantEnvelope, deliveries: Delivery[]): Promise<void> {
  const bodies = deliveries.map((d): Body => ({ type: "deliver", tenant: envelopeOf(to), ...d }));
  for (let i = 0; i < bodies.length; i += 100) await queue.sendBatch(asBatch(bodies.slice(i, i + 100)));
}

async function publish({ envelope }: Job<"publish">, env: DeliveryEnv): Promise<Record<string, unknown>> {
  const { orgId, requestId } = envelope;
  const inCompany = await companyOfEnvelope(env, envelope);
  const events = await inCompany((query) => unpublishedEvents(query, orgId, PUBLISH_AT_ONCE));
  if (events.length === 0) return { outcome: "nothing_new" };
  // Only this company's people are asked, so another company's subscription is never even looked at.
  const notes = events.map(({ id, seq, name }) => ({ id, seq, name }));
  let deliveries = 0;
  for (const userId of await memberIds(env.AUTH_DB, orgId)) {
    const theirs = await userStateOf(env, { orgId, userId }).noteEvents(notes);
    await queueDeliveries(env.EVENTS, { orgId, userId, requestId }, theirs);
    deliveries += theirs.length;
  }
  // Last. If anything above fails, all of it is done again, and what was already sent is recognised.
  await inCompany((query) => markPublished(query, orgId, events.map((e) => e.id)));
  if (events.length === PUBLISH_AT_ONCE) await announce(env.EVENTS, envelope); // there may be more
  return { outcome: "published", events: events.length, deliveries };
}

const FORBIDDEN = { code: -32024, message: "Forbidden", data: { reason: "Access revoked" } };

async function deliver(job: Job<"deliver">, env: DeliveryEnv, attempts: number): Promise<Record<string, unknown>> {
  const { envelope, subscription_id, event_id } = job;
  const state = userStateOf(env, envelope);
  const inCompany = await companyOfEnvelope(env, envelope);
  const event = await inCompany((query) => eventById(query, envelope.orgId, event_id));
  // Rights are read NOW, right before sending. The person may have left since they subscribed.
  const member = await recheckEnvelope(env.AUTH_DB, envelope);
  if (!member.ok) {
    const ended = await state.endSubscriptions();
    await Promise.all(ended.map((target) =>
      post(target, `msg_terminated_${crypto.randomUUID()}`, { type: "terminated", error: FORBIDDEN })));
    return { outcome: "access_ended", subscriptions: ended.length };
  }
  const pending = await state.deliveryJob(job);
  if (!pending) return { outcome: "already_done" };
  if (!event) {
    await state.deliveryDone(job, null, true);
    return { outcome: "no_such_event" };
  }
  const sent = await post(pending.target, pending.message_id, {
    eventId: event.id, name: event.name, timestamp: event.occurred_at, data: event.data, cursor: encodePosition(pending.position),
  });
  if (sent.ok) {
    await state.deliveryDone(job, null, true);
    return { outcome: "delivered" };
  }
  const over = sent.final || attempts >= MAX_TRIES;
  await state.deliveryDone(job, sent.error, over);
  return { outcome: over ? "gave_up" : "retry", error: sent.error };
}

// A message that failed every time because this server's own parts did not answer.
async function giveUp(job: Job<"publish"> | Job<"deliver">, env: DeliveryEnv): Promise<Record<string, unknown>> {
  // The outbox still has these events, and the hourly check asks for them again.
  if (job.type === "publish") return { outcome: "left_in_outbox" };
  await userStateOf(env, job.envelope).deliveryDone(job, "connection_refused", true);
  return { outcome: "gave_up" };
}

async function handle(message: Message, queue: string, env: DeliveryEnv): Promise<void> {
  const parsed = bodyShape.safeParse(message.body);
  const envelope = parsed.success ? parseEnvelope(parsed.data.tenant) : null;
  if (!parsed.success || !envelope) {
    console.error(JSON.stringify({ event: "event_message", outcome: "unreadable", messageId: message.id }));
    return message.ack();
  }
  const job = { ...parsed.data, envelope };
  // Never a value from the event, and never the address: it can contain a key.
  const about = {
    org: envelope.orgId, event: "event_message", type: job.type, requestId: envelope.requestId, attempt: message.attempts,
    ...(job.type === "deliver" ? { eventId: job.event_id, subscriptionId: job.subscription_id } : {}),
  };
  try {
    const result = await inBackgroundSpan(`queue event ${job.type}`, envelope, { attempt: message.attempts }, async (add) => {
      const done = queueKind(queue) === "events-dlq" ? await giveUp(job, env)
        : job.type === "publish" ? await publish(job, env) : await deliver(job, env, message.attempts);
      add({ outcome: String(done.outcome) });
      return done;
    });
    console.log(JSON.stringify({ ...about, ...result }));
    if (result.outcome === "retry") message.retry({ delaySeconds: eventRetryDelay(message.attempts) });
    else message.ack();
  } catch (error) {
    const delaySeconds = eventRetryDelay(Math.min(message.attempts, 6));
    console.error(JSON.stringify({ ...about, outcome: "retry", error: errorType(error), delaySeconds }));
    message.retry({ delaySeconds });
  }
}

export async function consumeEvents(batch: MessageBatch, env: DeliveryEnv): Promise<void> {
  await Promise.all(batch.messages.map((message) => handle(message, batch.queue, env)));
}

// The hourly check. It reads only the list of companies: each one's events are read later, by its own
// message, under its own row-level security.
export async function sweepOutboxes(env: DeliveryEnv): Promise<void> {
  const { results } = await env.AUTH_DB.prepare('SELECT "id" FROM "organization"').all<{ id: string }>();
  const requestId = crypto.randomUUID();
  const bodies = results.map(({ id }): Body => ({ type: "publish", tenant: { orgId: id, userId: SWEEPER, requestId } }));
  for (let i = 0; i < bodies.length; i += 100) await env.EVENTS.sendBatch(asBatch(bodies.slice(i, i + 100)));
  console.log(JSON.stringify({ event: "outbox_sweep", by: SWEEPER, companies: bodies.length, requestId }));
}
