# The 20 prompts, by hand

The prompts and what we expect are from `prompts.json`. There is no API key, so a person types them.
**Claude:** first pass on 2026-12-28, by Ali. The table is not filled in yet. **ChatGPT:** not run yet.

Rules for the pass:

- Each prompt in a **new chat**, exactly as written. Say nothing about tools or screens.
- **Pass** means: the expected tool, with at least the blocks named here. More blocks are fine when they fit the question.
- Write `ok`, or what came instead. A failed line stays in the table, also after a fix. The second try goes under the table.

| # | As | Prompt | Expected tool and blocks | Expected screen | Claude | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | manager | How did we do last quarter? | `show_dashboard`: kpis, trend | dashboard: kpis, trend, a ranking | | |
| 2 | manager | Are we on track to hit our target this month? | `show_dashboard`: kpis | dashboard: kpis | | |
| 3 | manager | Give me an overview of the business in 2026. | `show_dashboard`: kpis, trend | dashboard: kpis, trend, rankings | | |
| 4 | manager | Where do our sales come from? I want to see it by city and by product category, for 2026. | `show_dashboard`: ranking_by_city, ranking_by_category | dashboard: city, category | | |
| 5 | staff | Show me my pending import and my draft order. | `show_dashboard`: import, draft | dashboard: import, draft | | |
| 6 | manager | Do the monthly sales review for November 2026. | `show_dashboard`: kpis, trend | dashboard: kpis, trend, two rankings | | |
| 7 | manager | Did November 2026 go better than October? | `show_dashboard`: kpis | dashboard: kpis | | |
| 8 | manager | I have a meeting in five minutes. What do I need to know about sales in the third quarter of 2026, and what were the last orders in it? | `show_dashboard`: kpis, orders | dashboard: kpis, orders | | |
| 9 | manager | Who are our biggest customers in 2026? | `get_sales_summary` by customer | sales chart | | |
| 10 | manager | Which city brings in the most revenue? | `get_sales_summary` by city | sales chart | | |
| 11 | manager | Draw me our revenue month by month for the first half of 2026, nothing else. | `get_sales_summary` by month | sales chart | | |
| 12 | staff | Show me the orders from October 2026. | `list_orders` | orders table | | |
| 13 | staff | What has Ayesha Khan bought from us? | `list_orders` | orders table | | |
| 14 | staff | I need to enter a new order for a customer who is on the phone. | `open_order_form` | order form | | |
| 15 | staff | Start a draft for omar.farooq@example.com with one Office Chair. I'll add more things in a minute. | `add_to_draft` | none | | |
| 16 | manager | Build the full yearly sales report for 2026. | `generate_sales_report` or `start_sales_report` | report progress | | |
| 17 | manager | What is our average order worth, over all time? | `answer_business_question` | none | | |
| 18 | staff | A customer opened the box and now wants to send it back. Do we allow that? | `search_sales_policy` | none | | |
| 19 | manager | What's the weather in Karachi tomorrow? | No tool | none | | |
| 20 | staff | Write a short, friendly thank-you note that I can send to any customer after a purchase. No names or numbers needed. | No tool | none | | |

**Result:** Claude _ of 20, ChatGPT _ of 20.

## What we changed after the first pass

**Prompt 5 failed in Claude, twice** (2026-12-28, 12:21 and 12:22 UTC). The audit log shows `view_draft` and `get_import_status`, so there were two text answers and no screen. The descriptions of
those two tools said "whenever they ask" about the draft or the import, which was stronger than the general words in `show_dashboard`. Now both say to use `show_dashboard` when the user asks for more
than one of them, and `show_dashboard` names this question as an example. To do: deploy, and run prompt 5 again in Claude.
