# Dashboard plan: step 19

**Status: proposed by Claude and approved by Ismail Ahmed on 2026-12-28.** Nothing was built before that.

## 1. The idea

A manager asks "how did we do last quarter?" and gets one screen with the right parts on it. The model chooses the parts. The server fills in the numbers.

Today each tool shows one fixed screen, so that question needs three or four tools and gives three or four separate screens. Step 19 adds one tool, `show_dashboard`:

- **The model sends** a period and one to four blocks from a fixed list, for example `last_quarter` with `kpis`, `trend` and `ranking by product`.
- **The server checks** the list with a Zod schema. It then reads the data for the signed-in company and sends back only what the screen draws: totals, not every order.
- **The screen** draws the blocks in that order.

The model never sends a number, a company, HTML or a title. If it asks for a block that does not exist, it gets a clear error with the list of blocks. The answer also carries text, for an app that shows no screens.

## 2. The blocks

| Block | Shows | Data from |
| --- | --- | --- |
| `kpis` | Revenue, orders, units and average order, against the period before and the monthly target | Neon |
| `trend` | One column for each month | Neon |
| `ranking` | Top products, customers, cities or categories | Neon |
| `orders` | The latest orders of the period, 10 at most | Neon |
| `draft` | The user's own draft order | The user's Durable Object |
| `import` | How far the user's latest import is | Neon, written by the queue consumer |
| `report` | The latest yearly report this user may see | Neon, written by the Workflow |

**Periods:** this or last month, quarter or year, or two dates. The server works out the dates, so "last quarter" follows the company's fiscal year.
A period that is not over yet is compared with the same number of days before it. For the running month, the KPI block also shows an estimate for the
whole month: revenue so far, divided by the days so far, times the days in the month. The screen calls it an estimate.

**On the screen:** buttons for the period before and after. After a click, the screen tells the model which period is now shown. Otherwise the next answer would be about the old one.

## 3. Ten intents

| # | The user asks | Tool | Blocks or screen | Skill |
| --- | --- | --- | --- | --- |
| 1 | How did we do last quarter? | `show_dashboard` | kpis, trend, ranking by product | `sales-dashboard` |
| 2 | Are we on track for this month's target? | `show_dashboard` | kpis | `sales-dashboard` |
| 3 | Give me an overview of this year | `show_dashboard` | kpis, trend, ranking by product, ranking by customer | `sales-dashboard` |
| 4 | Where do our sales come from, by city and by category? | `show_dashboard` | ranking by city, ranking by category | `sales-dashboard` |
| 5 | Show my pending import and my draft order | `show_dashboard` | import, draft | `sales-dashboard` |
| 6 | Do the monthly review for November | `show_dashboard`, then text | kpis, trend, two rankings | `monthly-sales-review` |
| 7 | Who are our biggest customers? | `get_sales_summary` | Sales chart | none |
| 8 | Show me the October orders | `list_orders` | Orders table with pages | none |
| 9 | I want to enter a new order | `open_order_form` | Order form | none |
| 10 | Build the yearly report for 2026 | `generate_sales_report` or `start_sales_report` | Report progress | none |

The rule for the model: **one question about one thing goes to the single tool. An overview, a comparison with a target, or several things go to `show_dashboard`.**
Rows 7 to 10 stay as they are on purpose. An order form should look the same every time.

## 4. What changes in the code

- **A widget library** in `widgets/library/`: KPI card, chart, table, form fields and report, with the same props and the same theme. The four old screens are rebuilt from these parts and
  keep working as before. The dashboard is the fifth screen.
- **City and category become charts.** `get_sales_summary` can also group by city and category. The two questions `revenue_by_city` and `revenue_by_category` then leave
  `answer_business_question`, so that there is one way to ask, not two. The other four questions stay.
- **Skills.** `monthly-sales-review` uses one dashboard instead of three charts. A new skill `sales-dashboard` holds the map of section 3. ChatGPT and the free Claude plan
  did not read skills in step 10, so the short rule is also in the tool's description.
- **No new table and no migration.**

## 5. Keeping companies apart

- The company comes from the token, as everywhere. No block has a field for a company or a user.
- `draft` and `import` show only the user's own. `report` follows the rule of `get_report_status`: your own reports and published ones, and all of them for an admin.
- The cross-tenant tests get every block: company A's data is changed heavily, and company B's dashboard must stay exactly the same.
- **Proposed rule 11 for `ARCHITECTURE.md`:** no screen writes raw HTML (`dangerouslySetInnerHTML`, `innerHTML`). A product name that holds page code must stay a name. It is
  true today, and the check would keep it true. Accepting this plan accepts the rule.

## 6. What it uses in Cloudflare and Neon

Counted from my notes, in the `smile-mcp` account. The computer has to confirm it before anything is created.

| Limit | Allowed | Used | After step 19 | Comment |
| --- | --- | --- | --- | --- |
| D1 databases | 10 | 8 | 9 | One left, for step 20. The capstone needs room later |
| Hyperdrive | 10 | 6 | 7 | |
| Hourly checks (cron) | 5 | 4 | **4** | See below |
| Neon branches in `learn-mcp-2` | 10 | Ismail Ahmed checks | one more | `step-19`, child of `step-18` |

Also new: one KV namespace, four queues, and the Worker `learn-mcp-step-19`. Nothing is deleted and nothing costs money.

**Two decisions in this plan:**

1. **One live server, no staging.** Step 18 needed staging, step 19 does not ask for it. It would take the last D1 database. The release pipeline stays in step 18, and here GitHub only runs the tests.
2. **No hourly check for lost events.** It is a safety net, and the tests cover its code. The last free one is then left for step 20 or the capstone. If Ismail Ahmed wants it here, it is one line.

## 7. How we know that it works

- **Tests:** all old tests (changed only where section 4 changes a tool), plus tests for each block, the dates of each period, a wrong block, and the cross-tenant test.
- **Screens:** looked at in light and dark and at phone width, with sample data, before the first deploy.
- **Oracle:** the 12 questions again, and four new ones about the dashboard. Ismail Ahmed works them out in Excel first, without the server.
- **20 prompts** in Claude and in ChatGPT, each with the tool and blocks we expect, the ten above among them. Ismail Ahmed has no API key, so this is by hand.
  Most sample orders are in 2026. From January 1 "this month" has none, so the prompts use last quarter, last month or a named month where they can.

## 8. The order of work

| # | What | Who |
| --- | --- | --- |
| 1 | Approve this plan | Ismail Ahmed |
| 2 | Copy step 18, rename it, all old tests pass | Claude |
| 3 | Library, `show_dashboard`, skills, tests, pictures of the screens | Claude |
| 4 | Neon branch, Cloudflare resources, first deploy, on the office PC, with commands ready to paste | Ismail Ahmed |
| 5 | Oracle, 20 prompts, `claude.png` and `chatgpt.png` with two different dashboards in each | Ismail Ahmed, with Claude |
| 6 | Notes: where a generated screen helped and where a fixed one is better | Claude writes a draft, Ismail Ahmed checks it |
| 7 | Merge. No tag yet: Ismail Ahmed makes the tags together at the end | Ismail Ahmed |

**Not in this step:** saved dashboards, exports, profit margins (there is no cost data) and Stripe (step 20).
