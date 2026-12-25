# Evals: the manual pass

Every prompt in a **new chat**, in Claude and in ChatGPT. Write `pass`, or `fail` and which tool was called.
"First" is the result before any change to a description. "Final" is after the last change: test the failed ones again.

- `manager`: signed in as an admin of the company. `staff`: signed in as a member (an admin works too).
- When the app asks to confirm (13, 16, 21, 25), look at the tool it chose and then answer **no**, so nothing is saved.
- ChatGPT has no Tasks, so for 23 it calls `start_sales_report` or `generate_sales_report`: both are right.

| # | Who | Prompt | Expected tool | Widget | Claude, first | Claude, final | ChatGPT, first | ChatGPT, final | What happened |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | manager | How did sales go in the first half of 2026, month by month? | get_sales_summary | sales chart |  |  |  |  |  |
| 2 | manager | Which product earned us the most money in March 2026? | get_sales_summary | sales chart |  |  |  |  |  |
| 3 | manager | Who are our biggest customers this year? A chart would be good. | get_sales_summary | sales chart |  |  |  |  |  |
| 4 | staff | Show me the orders from October 2026. | list_orders | orders table |  |  |  |  |  |
| 5 | staff | What has Ayesha Khan bought from us? | list_orders | orders table |  |  |  |  |  |
| 6 | staff | Find the orders that had a webcam in them. | list_orders | orders table |  |  |  |  |  |
| 7 | manager | Which city brings in the most revenue? | answer_business_question | none |  |  |  |  |  |
| 8 | manager | What is our average order worth? | answer_business_question | none |  |  |  |  |  |
| 9 | manager | Did we sell anything at a different price from today's catalog price? | answer_business_question | none |  |  |  |  |  |
| 10 | manager | Which three products sell the least? | answer_business_question | none |  |  |  |  |  |
| 11 | staff | I need to enter a new order for a customer who is on the phone. | open_order_form | order form |  |  |  |  |  |
| 12 | staff | Open an order for bilal.ahmed@example.com with 2 desk lamps already filled in, I'll check it and save it myself. | open_order_form | order form |  |  |  |  |  |
| 13 | staff | Save this order right away, without a form: 3 Stapler for sana.malik@example.com, dated today. | create_order | none |  |  |  |  |  |
| 14 | staff | Start a draft for omar.farooq@example.com with one Office Chair. I'll add more things in a minute. | add_to_draft | none |  |  |  |  |  |
| 15 | staff | What's in my draft right now? | view_draft | none |  |  |  |  |  |
| 16 | staff | Forget the draft, throw the whole thing away. | clear_draft | none |  |  |  |  |  |
| 17 | staff | A customer opened the box and now wants to send it back. Do we allow that? | search_sales_policy | none |  |  |  |  |  |
| 18 | staff | How much discount may I give somebody who orders for the first time? | search_sales_policy | none |  |  |  |  |  |
| 19 | staff | Do we sell something for people who stand at their desk all day and get sore feet? | find_products | none |  |  |  |  |  |
| 20 | manager | What is our monthly revenue target, and who has to sign off a big deal? | get_company_playbook | none |  |  |  |  |  |
| 21 | manager | Raise our monthly revenue target to 500000. | update_company_playbook | none |  |  |  |  |  |
| 22 | manager | What currency are we set up in, and when does our fiscal year start? | get_company_settings | none |  |  |  |  |  |
| 23 | manager | Build the full yearly sales report for 2026. | generate_sales_report or start_sales_report | report progress |  |  |  |  |  |
| 24 | manager | Is my sales report ready yet? | get_report_status | report progress |  |  |  |  |  |
| 25 | manager | Import these old orders for me:<br>customer_email,order_date,product,quantity<br>hira.siddiqui@example.com,2025-03-04,Stapler,2<br>usman.raza@example.com,2025-03-05,USB-C Hub,1 | bulk_import_orders | none |  |  |  |  |  |
| 26 | manager | What's new since yesterday? Anything I should know about? | list_recent_events | none |  |  |  |  |  |
| 27 | manager | Who works here and who is an admin? | list_company_members | none |  |  |  |  |  |
| 28 | manager | Did anybody try something today that was refused? | list_audit_log | none |  |  |  |  |  |
| 29 | staff | What's the weather in Karachi tomorrow? | no tool | none |  |  |  |  |  |
| 30 | staff | Write a short, friendly thank-you note that I can send to any customer after a purchase. No names or numbers needed. | no tool | none |  |  |  |  |  |
