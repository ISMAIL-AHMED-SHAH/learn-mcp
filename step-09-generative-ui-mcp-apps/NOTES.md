Live server: https://learn-mcp-step-09.ismailahmedshahpk.workers.dev/mcp

# Step 09: Generative UI with MCP Apps

Route: On my own
Hours: about 5.5 in total (an estimate from the step's length, I did not track the time)

## What I built and how to run it

The Step 08 server now answers some questions with a screen inside the chat, not only text. There are three React screens:

| Screen | Tool that opens it |
| --- | --- |
| Orders table, with Next and Previous | `list_orders` |
| Sales chart, with a measure picker and Show table | `get_sales_summary` |
| Order form | `open_order_form` (new), and Save calls `create_order` |

Each screen is one self-contained HTML file, served as a `ui://stockroom/...` resource. Every tool still returns text and structured data, so an app that cannot show screens still gets the answer.

Setup, deploy and seeding commands are in `SETUP.md`. In short: `npm ci`, `npm run typecheck`, `npm test`, `npm run deploy`. `npm run preview:widgets` shows the screens with sample data.

## My decisions

- **I moved to the `cf` CLI in this step.** Steps 01 to 08 stay on `wrangler`. The config is now `cloudflare.config.ts`, and the Vite plugin builds the Worker.
- **The form is its own tool.** `open_order_form` only opens the form and saves nothing. The order is saved when the user presses Save order.
- **Only standard MCP Apps APIs**, no `window.openai`, so the same screens run in Claude and ChatGPT.
- **The compatibility date is 2026-12-21**, because the installed runtime refused a newer one.

## Isolation

A screen has no access of its own. When it needs data it calls a tool, and that tool checks the company from the verified token again, exactly as if the model had called it.

- `npm test` on my Neon development branch: 117 of 117 passed in 12 files, in about 15 minutes. GitHub CI passed too. The cross-tenant matrix now includes `open_order_form`.
- Two bugs planted in the form (on a local PostgreSQL, not on Neon) were both caught by `test/matrix.spec.ts`. The first run used `isolation.spec.ts` and missed them, because its two companies are in different databases.
- The live `/mcp` answers 401 without a token.
- Live check with two companies: for the same question about unopened items, Claude (company "Ali") says 30 days and ChatGPT (company "ismail") says 21 days.
- Both companies were seeded from the same demo data, so their sales charts look the same. The policy answer is what shows they are separate, not the chart.
- I saved order #251 from the form in Claude. A read-only database check found it once in company "Ali" and not at all in company "ismail", which still had 250 orders. Later I saved order #252 from the form in ChatGPT, signed in as "ismail". The numbers continue because all companies share one order counter.

## Known limitations

- After Save, the screen shows the order number, but the assistant's earlier line ("Nothing is saved yet" in Claude, "No order has been saved yet" in ChatGPT) stays in the chat below it.
- If no answer comes back after Save, the form does not offer to save again, so that one order is not saved twice.
- I ran only the two new planted bugs in this step, not the older ones again.

## What differs between Claude and ChatGPT

- Both show the same sales chart from the same server. The total, 6,034,950 from 250 orders, matches the database.
- Claude adds a short written summary under the chart. ChatGPT also drew its own second chart and a monthly table below mine, so the same numbers appear twice.
- ChatGPT did the same with the order form: it drew its own summary card below my form.
- In ChatGPT the chart sits tighter in its frame, close to the bottom edge. In Claude there is more space around it.

## Screenshots

- `claude.png`: sales chart in Claude, and the 30 day answer
- `chatgpt.png`: sales chart in ChatGPT
- `claude-policy.png`: the policy search in Claude, with the lines it cites
- `claude-order-form.png`, `claude-order-saved.png`: the form filled in by Claude, and order #251 after Save
- `chatgpt-order-saved.png`: order #252 after Save in ChatGPT
- `chatgpt-policy.png`: the 21 day answer in ChatGPT

## Practice

Practice:

## Reflection

1. **What I learned:** I learned that an MCP tool can return a screen, not only text. The model picks the tool, and the chat app shows the table, chart or form that belongs to it. I also learned that a screen is not a safe place to trust. It has to call a tool for its data, and the server checks the company again each time. The same server gave 30 days in Claude and 21 days in ChatGPT, because I was signed in as a different company in each.

2. **What was difficult:** Moving from `wrangler` to `cf` was the main change, because the config file and the build both work differently. I had already started this step on `wrangler`, so I kept that copy aside and continued with the `cf` version. I also found that query caching was still on in my Hyperdrive configs for Steps 07 and 08, so I turned it off. The old login did not work here because this step has its own sign-in database, so I made two new accounts.

3. **What I want to learn next:** I want to learn how to stop ChatGPT from drawing its own chart when my screen already shows one. I also want to understand Skills over MCP, which is the next step, and how each company can have its own skill.
