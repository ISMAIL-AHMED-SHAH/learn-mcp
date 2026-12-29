Live server: https://learn-mcp-step-20.smile-mcp.workers.dev/mcp

# Step 20 notes: Billing and Distribution

Route: On my own
Hours: about 5 (an estimate)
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

- **No real customer can pay.** Stripe's sign-up did not offer Pakistan. My account is only for the sandbox, and I will not activate it for real payments. For real money I need another payment company or a business in a supported country. Only `src/stripe.ts` and `src/stripe-webhook.ts` would change much.
- **Everybody who signs up gets 100 free units**, so many accounts mean many free units.
- **The costs in `plan.md` are an estimate.** They were not measured with many users.
- **Claude showed the payment link as plain text**, not as a question of its own. The server offers the question only to an app that says it can show a link. The tests cover it, but I did not see it live.
- **When the server asks for a yes, Claude writes "Failed" beside the tool.** Nothing failed. In an app without question forms, the question travels as an error.
- **There is no sign-out button.** To change the test user I needed a private window. Once the connector joined the wrong company because of this.

## The live test, 2026-12-29

| What | Result |
| --- | --- |
| Company A buys Pro on `/billing` with Stripe's test card | Pro, 3,000 units. So Stripe's message reached the server |
| Company C asks for four reports on the Free plan | Three were built. The fourth was refused, with 13 units left |
| The same request in ChatGPT | Refused: 25 units needed, 13 left |
| Company C upgrades from the chat in Claude | A link to Stripe, then Pro. The 87 used units stayed |
| `get_my_plan` in both apps | Pro, 87 of 3,000 in both |
| Company B meanwhile | Free, 0 of 100. It never moved |
| Company B later builds four reports itself, on version 1.20.1 | Exactly 100 of 100. After that an approval and an import were refused, and `get_my_plan` still worked |
| `npm run check:isolation` | 8 of 8. Company A had 7 orders that nobody else has. The second company was C, because B had no units left |

**What the test found:** ChatGPT asked "do you authorize 25 units?" with only 13 left, and after my yes the server refused. Now the server refuses at once and asks nobody (version 1.20.1).

## The screenshots

- `chatgpt.png`: two screenshots, side by side. Left: a report is refused, because the monthly limit is reached. Right: "what is my plan?" after the upgrade.
- `claude.png`: two screenshots, side by side. Left: an import is refused on the Free plan, and the screen shows 100 of 100 units. Right: the upgrade from the chat and the Pro plan after it. The left one is company B, the right one company C.

## Practice

Practice:

## Reflection

1. **What I learned:** The page after a payment proves nothing, because anybody can open it. Only Stripe's signed message to my server may change a plan. And even then my server does not believe the text inside the message. It looks up the company in its own table and asks Stripe what is paid now.

2. **What was hard, and how I got past it:** To see the limit. My first four requests built nothing, because each one waited for my yes, and Claude showed "Failed" beside them. I thought something was broken. It was only the question about the cost. After I confirmed, three reports were built and the fourth was refused. The test also showed a real mistake: the server asked for my yes when there were not enough units. That is fixed now.

3. **What I will learn next on my own:** Which payment companies work for a business in Pakistan, and how much of this code I would have to change for one of them.
