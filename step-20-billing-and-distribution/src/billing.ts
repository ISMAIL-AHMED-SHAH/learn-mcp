// Starting a payment, and looking at a plan. Nothing here changes a plan: only src/stripe-webhook.ts does.
import type { Query } from "./db";
import type { PaidPlan, PlanName } from "./plans";
import { createCheckout, createCustomer, createPortal, paidNow, type Paid, type StripeEnv } from "./stripe";

// inShared comes from the tenant module, so the company was already checked.
export type Payer = { orgId: string; inShared<T>(fn: (query: Query) => Promise<T>): Promise<T> };

const CUSTOMER_SQL = "select stripe_id from public.billing_refs where org_id = $1 and kind = 'customer'";
const NOTE_SQL = "insert into public.billing_refs (stripe_id, org_id, kind) values ($1, $2, $3) on conflict do nothing";

export async function customerOf(query: Query, orgId: string): Promise<string | null> {
  const [row] = await query(CUSTOMER_SQL, [orgId]);
  return row ? String(row.stripe_id) : null;
}

// Where the person pays. A company that pays already gets Stripe's portal: a second checkout would be a second
// subscription. Stripe is asked, not our own table, because its message about a new payment may still be on its way.
export async function startPayment(env: StripeEnv & { BETTER_AUTH_URL: string }, payer: Payer, plan: PaidPlan): Promise<{ kind: "checkout" | "portal"; url: string }> {
  const { orgId, inShared } = payer;
  let customer = await inShared((query) => customerOf(query, orgId));
  if (!customer) {
    const made = await createCustomer(env, orgId);
    // Two admins at once: Stripe gives both the same customer, and the second note changes nothing.
    customer = await inShared(async (query) => {
      await query(NOTE_SQL, [made, orgId, "customer"]);
      return customerOf(query, orgId);
    });
    if (!customer) throw new Error("The Stripe customer was not saved");
  }
  if ((await paidNow(env, customer)).plan !== "free") return { kind: "portal", url: await createPortal(env, customer, env.BETTER_AUTH_URL) };
  const checkout = await createCheckout(env, customer, plan, env.BETTER_AUTH_URL);
  // Before anybody sees the address: a payment that arrives must find its company.
  await inShared((query) => query(NOTE_SQL, [checkout.id, orgId, "checkout"]));
  return { kind: "checkout", url: checkout.url };
}

const PLAN_SQL = `select plan, status, to_char(ends_at at time zone 'UTC', 'YYYY-MM-DD') as ends_on
from public.company_plans where org_id = $1`;

export async function planDetails({ orgId, inShared }: Payer): Promise<{ plan: PlanName; status: Paid["status"]; ends_on: string | null }> {
  const [row] = await inShared((query) => query(PLAN_SQL, [orgId]));
  return row ? (row as { plan: PlanName; status: string; ends_on: string | null }) : { plan: "free", status: "none", ends_on: null };
}
