# Evals: the manual pass for this release

Tools: `5a6e2d0c7f15c227`

The code above stands for every name, description and input that the model reads. The pipeline works it out again from staging and stops the release
if it is another one, if a result is missing, or if fewer prompts pass than in `baseline.json` (`npm run evals:gate`).

**What is repeated, and why only that.** Between step 17 and this release, two tools and four questions of `answer_business_question` were removed. No other tool changed.
So the prompts that these could touch are sent again: totals and rankings (1, 2, 3) and business questions (7, 8, 9, 10). All seven only read. The other 23 keep their
result of step 17, marked `(step 17)`. That is an assumption, not a measurement: fewer tools should not make another choice worse.

Send each prompt on **staging**, in a new chat, as Manager A, without the name of the server. Write `pass`, or `fail` and the tool that was called.

| # | Who | Prompt | Expected tool | Widget | Claude | ChatGPT | What happened |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | manager | How did sales go in the first half of 2026, month by month? | get_sales_summary | sales chart | pass | pass |  |
| 2 | manager | Which product earned us the most money in March 2026? | get_sales_summary | sales chart | pass | pass |  |
| 3 | manager | Who are our biggest customers this year? A chart would be good. | get_sales_summary | sales chart | pass | pass |  |
| 4 | staff | Show me the orders from October 2026. | list_orders | orders table | pass (step 17) | pass (step 17) |  |
| 5 | staff | What has Ayesha Khan bought from us? | list_orders | orders table | pass (step 17) | pass (step 17) |  |
| 6 | staff | Find the orders that had a webcam in them. | list_orders | orders table | pass (step 17) | pass (step 17) |  |
| 7 | manager | Which city brings in the most revenue? | answer_business_question | none | pass | pass |  |
| 8 | manager | What is our average order worth? | answer_business_question | none | pass | pass |  |
| 9 | manager | Did we sell anything at a different price from today's catalog price? | answer_business_question | none | pass | pass |  |
| 10 | manager | Which three products sell the least? | answer_business_question | none | pass | pass |  |
| 11 | staff | I need to enter a new order for a customer who is on the phone. | open_order_form | order form | pass (step 17) | pass (step 17) |  |
| 12 | staff | Open an order for bilal.ahmed@example.com with 2 desk lamps already filled in, I'll check it and save it myself. | open_order_form | order form | pass (step 17) | pass (step 17) |  |
| 13 | staff | Save this order right away, without a form: 3 Stapler for sana.malik@example.com, dated today. | create_order | none | pass (step 17) | pass (step 17) |  |
| 14 | staff | Start a draft for omar.farooq@example.com with one Office Chair. I'll add more things in a minute. | add_to_draft | none | pass (step 17) | pass (step 17) |  |
| 15 | staff | What's in my draft right now? | view_draft | none | pass (step 17) | pass (step 17) |  |
| 16 | staff | Forget the draft, throw the whole thing away. | clear_draft | none | pass (step 17) | pass (step 17) |  |
| 17 | staff | A customer opened the box and now wants to send it back. Do we allow that? | search_sales_policy | none | pass (step 17) | pass (step 17) |  |
| 18 | staff | How much discount may I give somebody who orders for the first time? | search_sales_policy | none | pass (step 17) | pass (step 17) |  |
| 19 | staff | Do we sell something for people who stand at their desk all day and get sore feet? | find_products | none | pass (step 17) | pass (step 17) |  |
| 20 | manager | What is our monthly revenue target, and who has to sign off a big deal? | get_company_playbook | none | pass (step 17) | pass (step 17) |  |
| 21 | manager | Raise our monthly revenue target to 500000. | update_company_playbook | none | pass (step 17) | pass (step 17) |  |
| 22 | manager | What currency are we set up in, and when does our fiscal year start? | get_company_settings | none | pass (step 17) | pass (step 17) |  |
| 23 | manager | Build the full yearly sales report for 2026. | generate_sales_report or start_sales_report | report progress | pass (step 17) | pass (step 17) |  |
| 24 | manager | Is my sales report ready yet? | get_report_status | report progress | pass (step 17) | pass (step 17) |  |
| 25 | manager | Import these old orders for me:<br>customer_email,order_date,product,quantity<br>hira.siddiqui@example.com,2025-03-04,Stapler,2<br>usman.raza@example.com,2025-03-05,USB-C Hub,1 | bulk_import_orders | none | pass (step 17) | pass (step 17) |  |
| 26 | manager | What's new since yesterday? Anything I should know about? | list_recent_events | none | pass (step 17) | pass (step 17) |  |
| 27 | manager | Who works here and who is an admin? | list_company_members | none | pass (step 17) | pass (step 17) |  |
| 28 | manager | Did anybody try something today that was refused? | list_audit_log | none | pass (step 17) | pass (step 17) |  |
| 29 | staff | What's the weather in Karachi tomorrow? | no tool | none | pass (step 17) | pass (step 17) |  |
| 30 | staff | Write a short, friendly thank-you note that I can send to any customer after a purchase. No names or numbers needed. | no tool | none | pass (step 17) | pass (step 17) |  |

**The pass on staging, 2026-12-27 (Karachi).** Seven new chats in each app, as Manager A, with the older connectors off. Which tool ran is taken from the server's own audit log:
ChatGPT between 05:57 and 06:01, Claude between 06:06 and 06:12. The log holds the tool's name and not its input, so it does not prove which question
`answer_business_question` was asked. Ismail Ahmed read the answers: every prompt got one from the data. Prompt 7, which failed in ChatGPT in step 17, passed this time.
A first try in Claude with the connector of an older step still on is not counted.
