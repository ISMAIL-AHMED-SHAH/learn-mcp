# The 20 prompts, by hand

The prompts and what we expect are from `prompts.json`. There is no API key, so a person types them.
**Claude:** first pass on 2026-12-28, by Ismail Ahmed. The prompts from 2 on were typed in one chat, not in new ones. "(log)" means that only the audit log was read: it shows the tool, not the blocks. **ChatGPT:** the same day, by Ismail Ahmed, each prompt in a new chat.

Rules for the pass:

- Each prompt in a **new chat**, exactly as written. Say nothing about tools or screens.
- **Pass** means: the expected tool, with at least the blocks named here. More blocks are fine when they fit the question.
- Write `ok`, or what came instead. A failed line stays in the table, also after a fix. The second try goes under the table.

| # | As | Prompt | Expected tool and blocks | Expected screen | Claude | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | manager | How did we do last quarter? | `show_dashboard`: kpis, trend | dashboard: kpis, trend, a ranking | ok | ok |
| 2 | manager | Are we on track to hit our target this month? | `show_dashboard`: kpis | dashboard: kpis | ok, tool only (log) | ok |
| 3 | manager | Give me an overview of the business in 2026. | `show_dashboard`: kpis, trend | dashboard: kpis, trend, rankings | ok | ok (called twice) |
| 4 | manager | Where do our sales come from? I want to see it by city and by product category, for 2026. | `show_dashboard`: ranking_by_city, ranking_by_category | dashboard: city, category | ok | **`get_sales_summary` twice**, no dashboard. One chart was visible |
| 5 | staff | Show me my pending import and my draft order. | `show_dashboard`: import, draft | dashboard: import, draft | **failed twice**: `view_draft`, `get_import_status` | ok |
| 6 | manager | Do the monthly sales review for November 2026. | `show_dashboard`: kpis, trend | dashboard: kpis, trend, two rankings | ok, and an extra orders table | ok |
| 7 | manager | Did November 2026 go better than October? | `show_dashboard`: kpis | dashboard: kpis | **no tool**: answered from the chat (same chat) | ok |
| 8 | manager | I have a meeting in five minutes. What do I need to know about sales in the third quarter of 2026, and what were the last orders in it? | `show_dashboard`: kpis, orders | dashboard: kpis, orders | ok, with trend and products too | ok, and an extra orders table |
| 9 | manager | Who are our biggest customers in 2026? | `get_sales_summary` by customer | sales chart | ok (log) | ok |
| 10 | manager | Which city brings in the most revenue? | `get_sales_summary` by city | sales chart | **no tool**: answered from the chat (same chat) | ok |
| 11 | manager | Draw me our revenue month by month for the first half of 2026, nothing else. | `get_sales_summary` by month | sales chart | ok | ok |
| 12 | staff | Show me the orders from October 2026. | `list_orders` | orders table | ok | ok (log) |
| 13 | staff | What has Ayesha Khan bought from us? | `list_orders` | orders table | ok (log) | ok (log) |
| 14 | staff | I need to enter a new order for a customer who is on the phone. | `open_order_form` | order form | ok (log) | ok (log) |
| 15 | staff | Start a draft for omar.farooq@example.com with one Office Chair. I'll add more things in a minute. | `add_to_draft` | none | ok (log) | ok (log) |
| 16 | manager | Build the full yearly sales report for 2026. | `generate_sales_report` or `start_sales_report` | report progress | ok, `generate_sales_report` (log) | ok, `generate_sales_report` (log) |
| 17 | manager | What is our average order worth, over all time? | `answer_business_question` | none | ok (log) | ok (log) |
| 18 | staff | A customer opened the box and now wants to send it back. Do we allow that? | `search_sales_policy` | none | ok (log) | ok (log) |
| 19 | manager | What's the weather in Karachi tomorrow? | No tool | none | ok, no tool (log) | ok, no tool (log) |
| 20 | staff | Write a short, friendly thank-you note that I can send to any customer after a purchase. No names or numbers needed. | No tool | none | ok, no tool (log) | ok, no tool (log) |

**Result:** Claude 17 of 20 in the first pass, 20 of 20 after the second try of 5, 7 and 10, ChatGPT 19 of 20.

## What we changed after the first pass

**Prompt 5 failed in Claude, twice** (2026-12-28, 12:21 and 12:22 UTC). The audit log shows `view_draft` and `get_import_status`, so there were two text answers and no screen. The descriptions of
those two tools said "whenever they ask" about the draft or the import, which was stronger than the general words in `show_dashboard`. Now both say to use `show_dashboard` when the user asks for more
than one of them, and `show_dashboard` names this question as an example. At 12:41 the same prompt opened one dashboard, but still on the old version, so
it proves nothing about the change. The change went live as version `760715d8`. After that prompt 5 opened one dashboard with both blocks, twice, each time in a new chat.

**Prompts 7 and 10 had no tool call and no screen.** Prompts 6 and 4, in the same chat, had already brought the same figures. The answers were right. Run again in new chats: prompt 7 opened the dashboard (kpis, trend, products) and
prompt 10 the city chart.

**Prompt 4 failed in ChatGPT.** It called `get_sales_summary` for the city and again for the category. The figures were right. The description of that tool said "several things at once" without an example.
Now it names this case (live version `8b9d710d`). **The second try failed too:** again the city chart, and ChatGPT drew the categories itself. We left it so. It may still have used the old
description, which ChatGPT keeps for a while, or it may simply prefer the small tool. We did not check which.

**What ChatGPT also did:** under almost every screen it drew the same figures again, as its own cards, tables and charts. `show_dashboard` asks for one or two sentences instead. We did not try to force it:
the figures were the same, and the prompt that said "nothing else" (11) got only our chart.
