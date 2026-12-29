// POST /stripe/webhook. Stripe calls it when a payment succeeds or a subscription changes. This is the only place that
// changes a plan (ARCHITECTURE.md, rule 13).
//
// The message is only a knock on the door. What it says about a company, a plan or a time is not used:
//   which company   from the Stripe ID that this server wrote down itself, never from metadata
//   which plan      asked from Stripe now. So an old message that comes late brings today's answer, and two messages
//                   from the same second need no order. Stripe says not to use an event's time for that:
//                   https://docs.stripe.com/webhooks#event-ordering
import { customerOf } from "./billing";
import type { DbEnv } from "./db";
import { paidNow, readEvent, type StripeEnv } from "./stripe";
import { companyOfPayment } from "./tenant";
import { errorType } from "./trace";

const MAX_BODY = 512 * 1024;

// One company's messages wait for each other here, so the last one to write is also the last one that asked Stripe.
const LOCK_SQL = "select pg_advisory_xact_lock(hashtextextended('billing:' || $1, 0))";
const ONCE_SQL = "insert into public.stripe_events (event_id, org_id, type) values ($1, $2, $3) on conflict do nothing returning 1";
const SAVE_SQL = `insert into public.company_plans (org_id, plan, status, ends_at) values ($1, $2, $3, $4)
on conflict (org_id) do update set plan = $2, status = $3, ends_at = $4, updated_at = now()`;

const answer = (status: number, text: string) => new Response(text, { status, headers: { "cache-control": "no-store" } });

export async function receivePayment(request: Request, env: DbEnv & StripeEnv): Promise<Response> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return answer(413, "Too large");
  const body = await request.text(); // the exact text: the signature covers it
  if (body.length > MAX_BODY) return answer(413, "Too large");
  const event = await readEvent(env, body, request.headers.get("stripe-signature"));
  if (!event) {
    console.warn(JSON.stringify({ event: "stripe_event_refused" }));
    return answer(400, "Not a valid event");
  }
  const log = (org: string | null, outcome: string, more: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ org, event: "stripe_event", id: event.id, type: event.type, outcome, ...more }));
  if (!event.lookFor) {
    log(null, "not_needed");
    return answer(200, "Not needed");
  }
  try {
    const company = await companyOfPayment(env, event.lookFor);
    if (!company) {
      // Not ours, and it never will be: this server writes an ID down before anybody can pay with it.
      log(null, "unknown_company");
      return answer(200, "Not ours");
    }
    const { orgId, inShared } = company;
    // One transaction. If Stripe or Neon fails, the note about the event is undone too, and Stripe sends it again.
    const outcome = await inShared(async (query) => {
      await query(LOCK_SQL, [orgId]);
      if ((await query(ONCE_SQL, [event.id, orgId, event.type])).length === 0) return "repeated";
      const customer = await customerOf(query, orgId);
      if (!customer) throw new Error("A company with a payment has no customer");
      const paid = await paidNow(env, customer);
      await query(SAVE_SQL, [orgId, paid.plan, paid.status, paid.ends_at]);
      return `plan_${paid.plan}`;
    });
    log(orgId, outcome);
    return answer(200, "Done");
  } catch (error) {
    console.error(JSON.stringify({ event: "stripe_event_failed", id: event.id, type: event.type, error: errorType(error) }));
    return answer(500, "Try again");
  }
}
