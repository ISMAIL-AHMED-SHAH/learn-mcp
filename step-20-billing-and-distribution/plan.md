# Billing plan: step 20

**Status: proposed by Claude and approved by Ismail Ahmed on 2026-12-28.** Nothing was built before that.

## 1. The idea

Every company gets a plan. The server checks the plan and the monthly usage at the start of every tool call. Payment happens on Stripe's own page, never in the chat. Only Stripe's message to the server (the webhook) can change a plan.

Everything runs in Stripe's test mode. No real money moves, and the server refuses to work with a live key.

## 2. The three plans

Usage is counted in **units**, because a yearly report costs much more work than one question.

| | Free | Pro | Team |
| --- | --- | --- | --- |
| Price for a month (test mode) | $0 | $29 | $99 |
| Units in a month, for the whole company | 100 | 3,000 | 15,000 |

| Action | Units |
| --- | --- |
| One tool call | 1 |
| A bulk import | 1 for every 10 rows, so 1,000 rows cost 100 |
| A sales report | 25 for each year it covers |
| `get_my_plan` and `upgrade_plan` | 0, and they still work when the limit is reached |

- **The month** is the calendar month in UTC. After an upgrade the used units stay and the limit goes up.
- **A costly action asks first.** If one action takes 20% of the monthly limit or more, the person sees the number of units and must say yes. A report of more than one year already asks a question. That question will also show the units, so there is one question and not two.
- **Work that our server could not finish** gives its units back, once. Work that stops because the plan ended does not.

**Do the prices cover the costs?** This is an estimate, and I will measure it after the build. A call makes about 15 database queries.

| Cost | Free allowance today | If we outgrow it |
| --- | --- | --- |
| [Cloudflare Workers](https://developers.cloudflare.com/workers/platform/pricing/) | 100,000 requests and 100,000 Hyperdrive queries a day, about 6,600 calls | $5 a month |
| [Neon](https://neon.com/docs/introduction/plans) | 100 CU-hours a month | $0.106 for a CU-hour. The smallest size (0.25 CU), awake all month, is about $19 |

So the whole server would cost about $25 a month at first, and one Pro company pays for it.

## 3. How a call is checked

1. The gate (`src/gate.ts`) already stands before every tool. It gets one more check, after the permission and before the work.
2. It reads the company's plan from Neon.
3. It asks a new Durable Object, one for each company and named `org:<orgId>`, to take the units. That object answers one call at a time, so 20 calls together cannot pass the limit.
4. If there are not enough units, nothing runs. The user reads what the limit is, when it starts again, and where an admin can upgrade.

A confirmed action is one action. The second half of the same call is not counted again. The apps' own polling for tasks and events costs no units, because the user did not ask for it.

## 4. How a payment works

1. An owner or admin asks to upgrade. Anyone else is refused by the server.
2. The server makes a Stripe Checkout session for **that** company and writes the session's ID next to the company in Neon.
3. The app shows a link to Stripe's page (URL-mode elicitation). Apps that cannot do this get the plain link.
4. Stripe calls `/stripe/webhook`. The server checks the signature, finds the company from its own stored ID, and changes the plan. It never believes a company name or ID inside the message.
5. `get_my_plan` shows the new plan. Coming back from Stripe's page changes nothing by itself.

A company that already pays gets Stripe's customer portal and not a second checkout, so it cannot end up with two subscriptions. The portal is also where it cancels.

### One change to the step's instructions

The step says to ignore an event that is **older** than the last change. Stripe's documentation says [not to use the event's time for the order](https://docs.stripe.com/webhooks#event-ordering), because it counts in whole seconds and two events can share one.

So an event is only a knock on the door. The server locks the company's row, asks Stripe what the subscription is **now**, and saves that answer. A late old event then brings the same current answer and cannot undo anything. The required test for a late event stays. Each event ID is still stored, so the same event works only once.

## 5. New tables, tools and pages

| New | What it is |
| --- | --- |
| Table `company_plans` | Plan, state and end date of each company |
| Table `billing_refs` | Which Stripe ID belongs to which company. The webhook has no signed-in user, so row-level security shows it one row, and only for the exact Stripe ID it asks for |
| Table `stripe_events` | The IDs of events that were handled |
| Tool `get_my_plan` | Plan, used units, when they start again. With a small screen that has no checkout in it |
| Tool `upgrade_plan` | Owners and admins only |
| Page `/billing` | Our own signed-in page for the upgrade link in a limit message |
| `DISTRIBUTION.md` | The checklists, privacy policy, terms, reviewer account and screenshots |

The three tables live in the shared database only, like the router's table, because a webhook arrives before the server knows the company.

**Two rules for `ARCHITECTURE.md`.** Accepting this plan accepts them:

- **Rule 12:** only `src/stripe.ts` talks to Stripe and reads its two secrets.
- **Rule 13:** only the webhook changes a plan. No tool and no page does.

## 6. The attacks we test

| Attack | What must happen |
| --- | --- |
| A normal member tries to upgrade the company | Refused |
| A webhook for company A's session names company B | Only A changes |
| A webhook with a wrong signature, or from live mode | Refused, nothing changes |
| The same event comes twice | The plan changes once |
| An old event comes after a newer one | The newer state stays |
| 20 calls at once with 5 units left | Exactly 5 work |
| The plan is cancelled while an import or report is waiting | The work stops at its next check, with a clear reason. Rows that were already saved stay |
| Company A uses all its units | Company B's number does not move |

All tests of step 19 must also still pass. The tests use a pretend Stripe, so GitHub needs no Stripe key.

## 7. Claude's and ChatGPT's directories

We prepare the papers. The step does **not** ask us to submit.

- **Claude** wants a title and a read or write mark on every tool, a privacy policy, a filled test account, and [3 to 5 PNG pictures at least 1,000 pixels wide](https://claude.com/docs/connectors/building/submission).
- **ChatGPT** allows [no plans, no upgrades and no checkout links](https://developers.openai.com/plugins/plugin-guidelines#commerce-and-monetization) in a listed plugin. So the server gets a switch, `UPGRADE_LINKS`. When it is off, the limits stay, but `upgrade_plan`, the prices and every link are gone. Our own test server keeps it on.

## 8. What it uses

From my notes. The computer confirms each number before anything is created.

| Limit | Allowed | Now | After step 20 |
| --- | --- | --- | --- |
| D1 databases in `smile-mcp` | 10 | 9 | **10, full** |
| Hyperdrive in `smile-mcp` | 10 | 7 | 8 |
| Clocks (cron) in `smile-mcp` | 5 | 4 | 4, we add none |
| Neon branches in `learn-mcp-2` | 10 | Ismail Ahmed counts them | one more, `step-20`, child of `step-19` |

Also new: one KV namespace, four queues and the Worker `learn-mcp-step-20`. One live server and no staging, as in step 19. Nothing is deleted.

**After this, the capstone has no room for its D1 database in `smile-mcp`.** The first account has D1 room but no Hyperdrive room. We decide that in step 21. A third free account is the simplest way, because nothing has to be deleted.

## 9. Stripe from Pakistan

Pakistan is [not on Stripe's list of countries](https://stripe.com/global). That blocks real payments. This step needs only test mode, and Stripe says a new account [can test in a sandbox](https://docs.stripe.com/get-started/account/activate) before the business is verified. I could not check whether the sign-up form accepts Pakistan, so this is the first thing to try.

- **If it works:** stop after the sign-up. Do not verify a business and do not enter a bank account.
- **If it does not:** do not choose a false country. Stripe's command-line tool can make a [sandbox without an account](https://docs.stripe.com/cli/sandbox). It lasts 7 days, so we would make it just before the live test. After that, new upgrades stop working, but plans, limits and all other tools go on. `NOTES.md` would say so.

For real customers later, the plan needs another payment company or a business in a supported country. That goes into `NOTES.md` too.

## 10. The order of work

| # | What | Who | Where |
| --- | --- | --- | --- |
| 1 | Read this plan and say yes, or what to change | Ismail Ahmed | Anywhere |
| 2 | Try the Stripe sign-up (section 9). Copy no key into a chat | Ismail Ahmed | Any browser, **possible tonight** |
| 3 | Copy step 19, rename it, all old tests pass | Claude | Cloud |
| 4 | Plans, counting, Stripe, screen, attack tests, `DISTRIBUTION.md`, setup guide | Claude | Cloud |
| 5 | Neon branch, Cloudflare resources, first deploy, Stripe products, two Stripe secrets | Ismail Ahmed, with commands ready to paste | **One** PC, see below |
| 6 | Test purchase, reach a limit, upgrade, `get_my_plan`, `claude.png` and `chatgpt.png` | Ismail Ahmed, with Claude | Same PC |
| 7 | Notes and reflection: Claude writes a draft, Ismail Ahmed checks it | Both | Anywhere |
| 8 | Merge. No tag yet: the tags come together at the end | Ismail Ahmed | Anywhere |

**Which PC for step 5?** Both can do it. Choose one and stay on it, because the secret files stay on the PC where they are made.

| | Home laptop | Office PC |
| --- | --- | --- |
| The code | `git pull` first | `git pull` first |
| Cloudflare sign-in `second-account` | Worked there on 2026-12-25 | Worked there for step 19 |
| Neon and Stripe | In the browser | In the browser |
| Step 19's secret files | Not there, and **not needed** | There, and not needed |
| `.dev.vars.workers-ai`, only for policy search | Look for it in the step folders | It was missing in step 19 at first, then the search data was loaded |

**How we reach a limit without 100 questions:** a third test company on the Free plan asks for reports of four different periods, 25 units each. The fourth is refused. Then it upgrades with Stripe's test card. (Changed while building: the first idea was an import of 500 rows, but then the AI would have to copy 500 lines.) Companies A and B stay clean for the other checks.

**Not in this step:** real payments, taxes and invoices, yearly prices, a price for each user, and sending the server to a directory.
