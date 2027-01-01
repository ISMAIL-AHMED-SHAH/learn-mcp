Live server: https://learn-mcp-step-21.msmile.workers.dev/mcp

# Step 21 notes: Stockroom Inventory

Route: On my own
Hours: about 12 (an estimate over five days, I did not track the time)
<!-- Defence video: -->
Demo video: not recorded yet. The script is below, and I will put the link here

## What it is

Small distributors run their stockroom by asking Claude or ChatGPT. "What is running low?" opens a table. "Reorder it" opens a form. A manager says yes to a big order in the chat.

## The architecture

```text
Claude, ChatGPT -> Worker (Singapore) /mcp -> gate: token, scope, limit, log
                     |-- Better Auth + D1      who is it, which company, which role
                     |-- who.inCompany(...)    one transaction with the company set
                     |      Hyperdrive -> Neon Postgres, row-level security
                     |-- UserState (Durable Object)   draft order, call limit
                     |-- 4 React screens, 1 shared skill, 1 playbook per company
```

| What | Where |
| --- | --- |
| The rules for the shape of the code | `ARCHITECTURE.md` |
| Tables and row-level security | `db/migrations/` |
| Stock: the sum of its movements | `src/stock.ts` |
| Orders: limit, status, delivery | `src/orders.ts` |
| Who may do what | `src/tool-rules.ts`, `src/gate.ts` |
| Company isolation, threats | `TENANCY.md`, `SECURITY.md` |
| Setup, release, rollback | `SETUP.md`, `RELEASE.md` |

## The two extras, and why

- **A skill and a playbook (step 10).** Every company reorders by its own rules, and a new worker does not know them. One long tool description would give everybody the same rules. Where an app does not support skills, `get_company_playbook` gives the same rules.
- **State for each user in a Durable Object (step 11).** People build an order bit by bit while they walk through the stockroom, and an AI in a loop must not use up the database hours of everybody. KV can be a minute old, so a line could get lost. Both are plain tools, so they work in every app.

Everything else was left out. `plan.md`, section 4, has the reason for each one.

## My decisions

- **The stock is never stored as a number.** It is the sum of the movements, so every number can be explained.
- **The server decides about the limit.** Not the model, and not the person who writes the order.
- **The app sends nothing to a supplier.** It writes the text, a person sends it. A wrong order cannot be taken back.
- **Own staging and production, in an account of their own.** Nothing of the older steps was touched.

## Different from the plan

- More tools ask for a yes: also submitting and clearing a draft, inviting, settings and playbook.
- A supplier's minimum order is a warning, not a stop. Sometimes the supplier agrees on the phone.
- One more tool, `save_reorder_form`. Only the open form can use it.

## What the client changed

I talked to a real restaurant (`CLIENT.md`). When something runs out, they buy it in the market at a higher price, and the plan had nothing for that. So the server now records an urgent purchase with the money paid, and the dashboard shows the extra cost. Part deliveries and a link to WhatsApp were left out: copying the text is enough for now.

In the demo four people tried it on four devices. They could not tell whether something was really saved, so since 1.1.4 the chat has to say it after every change.

## What is weaker than it should be

- One delivery books a whole order. A part delivery needs a correction by hand.
- A manager may approve their own order.
- There is no email: an invitation is a link that somebody passes on, and a lost password needs me.
- Products come in one by one, or by a script at setup.
- An urgent purchase is recorded after it happened, so the approval limit does not stop it. The dashboard and the log show it.
- Names must be exact before anything is changed. Half a name needs one more call, with the closest products in the answer.
- Four releases went to production without my approval, because the box "Required reviewers" was not ticked in GitHub. Since 1.1.4 a release waits for me (`RELEASE.md`).
- The client has only tried it once. Two of the five acceptance tests pass, "it saves my time" does not, and two need the trial weeks (`CLIENT.md`).

## Evaluation results

25 prompts by hand: Claude 25 of 25, ChatGPT 25 of 25. In the first round Claude had only 18, and version 1.1.2 came out of that. Details in `evals/results.md`. The other levels are in `VERIFICATION.md`. I also had the code broken on purpose in 20 places. The tests missed four, so they are stricter now (`verification/broken-on-purpose.md`).

## Setup

`SETUP.md`, about 90 minutes: one Cloudflare account, one Neon project, two environments.

## The price

**$49 a month for one company with up to 10 people**, by invoice. All customers together cost about $25 a month: $5 for Cloudflare Workers Paid and about $19 for a small Neon database that is awake all month. So one customer pays for it. The first client offered 2,000 rupees, about $7. I take that as the price for the first shop: the trial fits into the free plans, and four shops at that price pay for the paid plans.

## Demo script (up to three minutes)

| Time | Show | Say |
| --- | --- | --- |
| 0:00 | Claude, empty chat | "This is a small food distributor. The storekeeper has no extra program, only this chat." |
| 0:15 | "What needs my attention today?" | "One screen: what is low, what is late, what waits for me." |
| 0:45 | "I want to reorder what is low from Indus Dairy." Press Save | "The form is filled in from the company's own rules. Below the limit it is approved at once." |
| 1:20 | As Staff A: "Approve purchase order 7." | "Refused. Staff cannot approve, whatever the chat says." |
| 1:40 | As Manager A: the same. Confirm, open the text for the supplier | "The boss is asked first. The app writes the text, a person sends it." |
| 2:10 | "The delivery for order 5 has arrived." Then "What is running low?" | "The stock is right again, and every change has a name." |
| 2:35 | The same question as Manager B | "Another company, the same server, only their own products." |
| 2:50 | Price | "$49 a month." |

## The service I would sell first

**The daily buying list, checked and ready, for small restaurants in Karachi.** The restaurant sends its counts and sales in Roman Urdu. Every morning it gets one list: what to buy, how much, from whom, with the text for WhatsApp. They do not buy software, they buy a list that is right.

- **To whom:** restaurants with 5 to 20 workers where the stock is in the owner's memory. The first one is Keamari Fast Foods.
- **Price per result:** 100 rupees for each list the owner accepts, so about 2,600 rupees for 26 working days. A list does not count when something on it was wrong, or when a product ran out that was not on it. This price is my idea, and no client has agreed to it yet. The client named 2,000 rupees a month for the app alone.
- **Who answers for it:** I look at every list before it goes out, until the lists of a whole month were right.

## Reflection

- **What I learned:** Leaving things out is a decision too. I had built queues, workflows and tasks in earlier steps, and this client needs none of them.
- **What was hard:** Two people can sell the last box at the same moment. The fix was to lock the product first and to count movements, not to store a number.
- **What I will learn next on my own:** How to talk to a client before I build, and how to ask for the price.
