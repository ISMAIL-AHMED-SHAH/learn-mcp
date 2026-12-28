// A pretend Stripe for the tests. It answers the few addresses that src/stripe.ts calls, and keeps what was sent.
// Nothing here goes over the network: every other outside address fails loudly.
import { env } from "cloudflare:workers";
import Stripe from "stripe";
import { vi } from "vitest";
import worker from "../../src/index";
import { priceKey, type PaidPlan } from "../../src/plans";

type Sub = { plan: PaidPlan; status: string; cancel_at_period_end?: boolean; cancel_at?: number; ends?: number };
export const pretend = {
  subscriptions: new Map<string, Sub[]>(), // by customer
  open: [] as { id: string; customer: string }[],
  expired: [] as string[],
  calls: [] as { path: string; params: URLSearchParams; key: string | null }[],
  down: false,
};
export const PERIOD_END = 1_800_000_000; // 2027-01-15

const list = (data: unknown[]) => Response.json({ object: "list", data, has_more: false, url: "/" });

function answer(method: string, path: string, params: URLSearchParams, headers: Headers): Response {
  pretend.calls.push({ path: `${method} ${path}`, params, key: headers.get("idempotency-key") });
  if (pretend.down) return Response.json({ error: { type: "api_error", message: "cus_secret is broken" } }, { status: 500 });
  switch (`${method} ${path}`) {
    case "POST /v1/customers":
      // The same key gives the same customer, as the real one does.
      return Response.json({ id: `cus_${headers.get("idempotency-key")!.split("-customer-")[1]}`, object: "customer" });
    case "GET /v1/subscriptions":
      return list((pretend.subscriptions.get(params.get("customer")!) ?? []).map((s, i) => ({
        id: `sub_${i}`, object: "subscription", status: s.status, cancel_at: s.cancel_at ?? null, cancel_at_period_end: s.cancel_at_period_end ?? false,
        items: { object: "list", data: [{ id: `si_${i}`, current_period_end: s.ends ?? PERIOD_END, price: { id: `price_${s.plan}`, lookup_key: priceKey(s.plan) } }] },
      })));
    case "GET /v1/checkout/sessions":
      return list(pretend.open.filter((s) => s.customer === params.get("customer")));
    case "GET /v1/prices":
      return list([{ id: `price_of_${params.get("lookup_keys[0]")}`, object: "price" }]);
    case "POST /v1/checkout/sessions": {
      const session = { id: `cs_test_${crypto.randomUUID()}`, customer: params.get("customer")! };
      pretend.open.push(session);
      return Response.json({ ...session, object: "checkout.session", url: `https://checkout.stripe.com/c/pay/${session.id}` });
    }
    case "GET /v1/billing_portal/configurations":
      return list([{ id: "bpc_other", metadata: {} }, { id: "bpc_ours", metadata: { app: "learn-mcp-step-20" } }]);
    case "POST /v1/billing_portal/sessions":
      return Response.json({ id: "bps_1", url: `https://billing.stripe.com/p/session/${params.get("customer")}` });
  }
  const expire = /^\/v1\/checkout\/sessions\/([\w-]+)\/expire$/.exec(path);
  if (method === "POST" && expire) {
    pretend.open = pretend.open.filter((s) => s.id !== expire[1]);
    pretend.expired.push(expire[1]);
    return Response.json({ id: expire[1], object: "checkout.session" });
  }
  throw new Error(`The pretend Stripe does not know ${method} ${path}`);
}

// For beforeEach. vi.unstubAllGlobals() ends it.
export function startPretendStripe(): void {
  pretend.subscriptions.clear();
  Object.assign(pretend, { open: [], expired: [], calls: [], down: false });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname !== "api.stripe.com") throw new Error(`No network in tests: ${url.hostname}`);
    const params = request.method === "GET" ? url.searchParams : new URLSearchParams(await request.text());
    return answer(request.method, url.pathname, params, request.headers);
  });
}
export const callsTo = (path: string) => pretend.calls.filter((c) => c.path === path);

// ---- What Stripe sends --------------------------------------------------------------------------
type Fields = { id?: string; type?: string; livemode?: boolean; created?: number; object: Record<string, unknown> };
export const eventBody = ({ id = `evt_${crypto.randomUUID()}`, type = "customer.subscription.updated", livemode = false, created = 1, object }: Fields) =>
  JSON.stringify({ id, object: "event", type, livemode, created, data: { object } });

// Sends a body to the real webhook. sign: another secret, or a finished header, for the attacks.
export async function knock(body: string, sign: { secret?: string; header?: string | null; timestamp?: number } = {}) {
  const header = sign.header !== undefined ? sign.header : await Stripe.webhooks.generateTestHeaderStringAsync({
    payload: body, secret: sign.secret ?? (env.STRIPE_WEBHOOK_SECRET as string), timestamp: sign.timestamp,
    cryptoProvider: Stripe.createSubtleCryptoProvider(),
  } as Parameters<typeof Stripe.webhooks.generateTestHeaderStringAsync>[0]);
  const request = new Request(`${env.BETTER_AUTH_URL}/stripe/webhook`, { method: "POST", body, headers: header ? { "stripe-signature": header } : {} });
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  return worker.fetch(request as never, env, ctx);
}
