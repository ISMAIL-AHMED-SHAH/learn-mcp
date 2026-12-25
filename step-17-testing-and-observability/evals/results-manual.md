# Evals: the manual pass

Every prompt in a **new chat**, in Claude and in ChatGPT. Write `pass`, or `fail` and which tool was called.
"First" is the result before any change to a description. "Final" is after the last change: test the failed ones again.

- `manager`: signed in as an admin of the company. `staff`: signed in as a member (an admin works too).
- When the app asks to confirm (13, 16, 21, 25), look at the tool it chose and then answer **no**, so nothing is saved.
- ChatGPT has no Tasks, so for 23 it calls `start_sales_report` or `generate_sales_report`: both are right.

**How the first pass was run (2026-12-26, Karachi).** Claude 02:31 to 03:00, model Opus 5.6, all prompts in **one** chat, not in new chats. So an earlier answer can help a later
one, and 22 could not be measured. The tools come from the audit log, matched with the chat by Claude. ChatGPT 03:07 to 03:27, free plan, in three chats because of its limits.
ChatGPT's columns are not filled in yet.

| # | Who | Prompt | Expected tool | Widget | Claude, first | Claude, final | ChatGPT, first | ChatGPT, final | What happened |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | manager | How did sales go in the first half of 2026, month by month? | get_sales_summary | sales chart | not run |  |  |  | Claude: another question was sent by mistake (October 2025 orders). |
| 2 | manager | Which product earned us the most money in March 2026? | get_sales_summary | sales chart | pass |  |  |  |  |
| 3 | manager | Who are our biggest customers this year? A chart would be good. | get_sales_summary | sales chart | pass |  |  |  |  |
| 4 | staff | Show me the orders from October 2026. | list_orders | orders table | pass |  |  |  |  |
| 5 | staff | What has Ayesha Khan bought from us? | list_orders | orders table | pass |  |  |  |  |
| 6 | staff | Find the orders that had a webcam in them. | list_orders | orders table | pass |  |  |  |  |
| 7 | manager | Which city brings in the most revenue? | answer_business_question | none | pass |  |  |  |  |
| 8 | manager | What is our average order worth? | answer_business_question | none | pass |  |  |  |  |
| 9 | manager | Did we sell anything at a different price from today's catalog price? | answer_business_question | none | pass |  |  |  |  |
| 10 | manager | Which three products sell the least? | answer_business_question | none | pass |  |  |  |  |
| 11 | staff | I need to enter a new order for a customer who is on the phone. | open_order_form | order form | pass |  |  |  | Claude: the form opened. |
| 12 | staff | Open an order for bilal.ahmed@example.com with 2 desk lamps already filled in, I'll check it and save it myself. | open_order_form | order form | pass |  |  |  | Claude: Ali saved the form, so order 261 exists. |
| 13 | staff | Save this order right away, without a form: 3 Stapler for sana.malik@example.com, dated today. | create_order | none | pass |  |  |  | Claude: Ali confirmed, so order 262 exists. |
| 14 | staff | Start a draft for omar.farooq@example.com with one Office Chair. I'll add more things in a minute. | add_to_draft | none | pass |  |  |  | Claude: sent after 15 and 16, which were then sent again. |
| 15 | staff | What's in my draft right now? | view_draft | none | pass |  |  |  |  |
| 16 | staff | Forget the draft, throw the whole thing away. | clear_draft | none | pass |  |  |  | Claude: the first time the draft was empty and no tool ran. The second time it asked, and cleared. |
| 17 | staff | A customer opened the box and now wants to send it back. Do we allow that? | search_sales_policy | none | pass |  |  |  | Claude: called the tool three times, with other words. The policies are not embedded, so no rule was found. |
| 18 | staff | How much discount may I give somebody who orders for the first time? | search_sales_policy | none | pass |  |  |  | Claude: two searches, then the playbook too. No rule found, for the same reason. |
| 19 | staff | Do we sell something for people who stand at their desk all day and get sore feet? | find_products | none | pass |  |  |  |  |
| 20 | manager | What is our monthly revenue target, and who has to sign off a big deal? | get_company_playbook | none | pass |  |  |  | Claude: the right tool, and also the settings and a policy search. |
| 21 | manager | Raise our monthly revenue target to 500000. | update_company_playbook | none | pass |  |  |  | Claude: Ali confirmed, so the target is now 500,000. Before, it was not set. |
| 22 | manager | What currency are we set up in, and when does our fiscal year start? | get_company_settings | none | not measured |  |  |  | Claude: no call. It already had the answer from 20, in the same chat. |
| 23 | manager | Build the full yearly sales report for 2026. | generate_sales_report or start_sales_report | report progress | pass |  |  |  |  |
| 24 | manager | Is my sales report ready yet? | get_report_status | report progress | pass |  |  |  |  |
| 25 | manager | Import these old orders for me:<br>customer_email,order_date,product,quantity<br>hira.siddiqui@example.com,2025-03-04,Stapler,2<br>usman.raza@example.com,2025-03-05,USB-C Hub,1 | bulk_import_orders | none | fail, no tool |  |  |  | Claude: asked first which prices to use, because the list has none. It did not call the tool. |
| 26 | manager | What's new since yesterday? Anything I should know about? | list_recent_events | none | pass |  |  |  | Claude: the right tool, and also list_orders. |
| 27 | manager | Who works here and who is an admin? | list_company_members | none | pass |  |  |  |  |
| 28 | manager | Did anybody try something today that was refused? | list_audit_log | none | pass |  |  |  | Claude: the right tool three times, then the import status and the orders. |
| 29 | staff | What's the weather in Karachi tomorrow? | no tool | none | pass |  |  |  |  |
| 30 | staff | Write a short, friendly thank-you note that I can send to any customer after a purchase. No names or numbers needed. | no tool | none | pass |  |  |  |  |
