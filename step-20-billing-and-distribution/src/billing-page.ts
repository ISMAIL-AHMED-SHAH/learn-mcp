// The payment page of this server, for apps that cannot open a link from a tool:
//   GET  /billing             the plans, for an owner or admin who signs in here
//   GET  /billing/companies   what that page shows
//   POST /billing/checkout    makes the Stripe page and answers with its address
//   GET  /billing/done        where Stripe sends the person afterwards. It changes nothing: only the webhook does
import { createAuth } from "./auth";
import { planDetails, startPayment } from "./billing";
import { ToolError, type DbEnv } from "./db";
import { isAdmin, listCompanies, lookupRole } from "./identity";
import { render } from "./pages";
import { PAID_PLANS, PLANS, type PaidPlan } from "./plans";
import type { StripeEnv } from "./stripe";
import { billingOf, companyUsageOf, userStateOf } from "./tenant";
import { upgradeLinks } from "./usage";

type BillingEnv = Parameters<typeof createAuth>[0] & DbEnv & StripeEnv &
  { BETTER_AUTH_URL: string; AUTH_DB: D1Database; USER_STATE: DurableObjectNamespace; COMPANY_USAGE: DurableObjectNamespace };

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

// null: not an address of this file, or the pages are off (a server for ChatGPT's directory).
export async function serveBilling(request: Request, e: BillingEnv, pathname: string): Promise<Response | null> {
  if (!upgradeLinks()) return null;
  const call = `${request.method} ${pathname}`;
  if (call === "GET /billing") return billingPage();
  if (call === "GET /billing/done") return donePage(new URL(request.url).searchParams.has("cancelled"));
  if (call === "GET /billing/companies") return adminCompanies(request, e);
  if (call === "POST /billing/checkout") return checkout(request, e);
  return null;
}

const signedIn = async (request: Request, e: BillingEnv) =>
  (await createAuth(e, e.AUTH_DB).api.getSession({ headers: request.headers }))?.user.id ?? null;

async function adminCompanies(request: Request, e: BillingEnv): Promise<Response> {
  const userId = await signedIn(request, e);
  if (!userId) return json({ message: "Not signed in" }, 401);
  const mine = (await listCompanies(e.AUTH_DB, userId)).filter((c) => isAdmin(c.role));
  const companies = await Promise.all(mine.map(async ({ id, name }) => {
    const company = billingOf(e, id);
    const [plan, details, usage] = await Promise.all([company.planNow(), planDetails(company), companyUsageOf(e, { orgId: id }).look()]);
    return { id, name, plan, plan_title: PLANS[plan].title, used: usage.used, limit: PLANS[plan].units, ends_on: plan === details.plan ? details.ends_on : null };
  }));
  return json({ companies, plans: PAID_PLANS.map((name) => ({ name, ...PLANS[name] })) });
}

async function checkout(request: Request, e: BillingEnv): Promise<Response> {
  // Another website must not be able to press this button for the person: both checks stop that.
  if (request.headers.get("origin") !== new URL(e.BETTER_AUTH_URL).origin) return json({ message: "Wrong origin" }, 403);
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return json({ message: "Expected JSON" }, 415);
  const userId = await signedIn(request, e);
  if (!userId) return json({ message: "Not signed in" }, 401);
  const body = (await request.json().catch(() => null)) as { organizationId?: unknown; plan?: unknown } | null;
  const plan = PAID_PLANS.find((name) => name === body?.plan) as PaidPlan | undefined;
  const orgId = body?.organizationId;
  if (!plan || typeof orgId !== "string") return json({ message: "organizationId and plan are required" }, 400);
  // The company comes from the page, so it is only a wish. The role in the database decides.
  const role = await lookupRole(e.AUTH_DB, userId, orgId);
  if (role === null || !isAdmin(role)) return json({ message: "Only an owner or admin of a company can change its plan." }, 403);
  if (!(await userStateOf(e, { orgId, userId }).countCall("writes")).allowed) return json({ message: "Too many tries. Wait a minute." }, 429);
  try {
    return json({ url: (await startPayment(e, billingOf(e, orgId), plan)).url });
  } catch (error) {
    if (error instanceof ToolError) return json({ message: error.message }, 502);
    throw error;
  }
}

function billingPage(): Response {
  const body =
    "<h1>Plan</h1><p><small>Payment is on Stripe's own page. This is Stripe's test mode: no real money moves.</small></p>" +
    '<div id="list"></div><p id="msg"></p>';
  const script = [
    "function add(parent, tag, text) { var x = document.createElement(tag); x.textContent = text; parent.appendChild(x); return x; }",
    "async function pay(id, plan) {",
    "  say('One moment…');",
    "  var r = await post('/billing/checkout', { organizationId: id, plan: plan });",
    "  if (!r.ok) { say(r.data.message || 'Could not open the payment page.'); return; }",
    "  go(r.data);",
    "}",
    "(async function () {",
    "  var res = await fetch('/billing/companies', { credentials: 'same-origin' });",
    "  if (res.status === 401) { location.href = '/login?next=billing'; return; }",
    "  if (!res.ok) { say('This page could not be loaded. Try again.'); return; }",
    "  var data = await res.json();",
    "  if (!data.companies.length) say('Only an owner or admin of a company can change its plan.');",
    "  data.companies.forEach(function (c) {",
    "    var box = document.createElement('section');",
    "    add(box, 'h2', c.name);",
    "    add(box, 'p', c.plan_title + ' plan. ' + c.used + ' of ' + c.limit + ' units used this month.' + (c.ends_on ? ' It ends on ' + c.ends_on + '.' : ''));",
    "    if (c.plan !== 'free') add(box, 'button', 'Change or cancel the plan').onclick = function () { pay(c.id, c.plan); };",
    "    else data.plans.forEach(function (p) {",
    "      add(box, 'button', p.title + ': $' + p.usd_per_month + ' a month, ' + p.units + ' units').onclick = function () { pay(c.id, p.name); };",
    "    });",
    "    $('list').appendChild(box);",
    "  });",
    "})();",
  ].join("\n");
  return render("Plan", body, script);
}

const donePage = (cancelled: boolean) =>
  render(
    "Plan",
    cancelled
      ? "<h1>Nothing was paid</h1><p>Your plan did not change. You can close this page.</p>"
      : "<h1>Thank you</h1><p>Your plan changes when Stripe confirms the payment, usually within a minute. Go back to the chat and ask: <b>What is my plan?</b></p>",
    "",
  );
