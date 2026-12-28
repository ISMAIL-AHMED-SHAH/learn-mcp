Live server: https://learn-mcp-step-20.smile-mcp.workers.dev/mcp

# Step 20 notes: Billing and Distribution

Route: On my own
Hours: not noted
<!-- Defence video: -->

## What I built and how to run it

Every company has a plan with a monthly limit. The server counts on every tool call. Payment is on Stripe's page, in test mode.

| What | Where |
| --- | --- |
| The three plans, their prices and what each action costs | `src/plans.ts` |
| The count for each company, one Durable Object | `src/company-usage.ts` |
| The check before every tool | `src/gate.ts`, `src/usage.ts` |
| The only code that talks to Stripe | `src/stripe.ts` |
| The only code that changes a plan | `src/stripe-webhook.ts` |
| `get_my_plan` and `upgrade_plan` | `src/plan-tools.ts`, `widgets/my-plan/` |
| The attacks on payment and limits | `test/billing/` |
| Directory papers | `DISTRIBUTION.md` |

`plan.md` is the plan I approved. `SETUP.md` has the setup.

## My decisions

- **Units, not calls.** A yearly report is much more work than one question, so it costs 25 and a question costs 1.
- **The server does not use the time of a Stripe event.** The step says to ignore an older event. Stripe's documentation says not to use the time for that. So the server asks Stripe what is true now. A late event then changes nothing, and the test for it is there.
- **A company that already pays goes to Stripe's portal** and not to a second payment page. Otherwise it could pay twice.
- **Units come back when our server fails**, but not when the company cancelled its plan.
- **Test mode only.** The server refuses a live key.

## What is weaker than it should be

- **No real customer can pay.** Pakistan is not on Stripe's list of countries. For real money I need another payment company or a business in a supported country. Only `src/stripe.ts` and `src/stripe-webhook.ts` would change much.
- **Everybody who signs up gets 100 free units**, so many accounts mean many free units.
- **The costs in `plan.md` are an estimate.** They were not measured with many users.
- **The app decides how the payment link looks.** Some apps show it as a question, others as plain text.

## The screenshots

Not made yet.

## Practice

Practice:

## Reflection

Draft. To be finished after the live test.
