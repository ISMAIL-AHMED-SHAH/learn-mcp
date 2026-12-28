# The oracle compared with the server

2026-12-28 10:47 UTC. **15 of 16 match.** Made by `npm run oracle`.
A planted wrong answer, one cent too much, was caught.

| # | Question | As user | Tool | Oracle | Server | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | What was our revenue in October 2026? | a | get_sales_summary | 516,790.00 | 516790 | match |
| 2 | How many orders did we get in October 2026? | a | list_orders | 20 | 20 | match |
| 3 | Which product had the highest revenue in 2026? | a | get_sales_summary | Office Chair | Office Chair | match |
| 4 | Who were our top 3 customers by revenue in 2026, biggest first? | a | get_sales_summary | Maryam Iqbal, Zainab Hussain, Sana Malik | Maryam Iqbal, Zainab Hussain, Sana Malik | match |
| 5 | How many orders did we get in October 2025, with its first and last day? | a | list_orders | 3 | 3 | match |
| 6 | What was our revenue in November 2025? | a | get_sales_summary | 16,799.54 | 16799.54 | match |
| 7 | What was our revenue in December 2024? | a | get_sales_summary | 0 | 0 | match |
| 8 | What is our average order value, over all orders? | a | answer_business_question | 23,645.91 | 23645.91 | match |
| 9 | How much have we sold in Electronics, over all orders? | a | get_sales_summary | 2,291,899.82 | 2291899.82 | match |
| 10 | How many Staplers have we sold, over all orders? | a | get_sales_summary | 141 | 141 | match |
| 11 | How many orders did company A get in October 2025? (asked by company B) | b | list_orders | 0 | 0 | match |
| 12 | What was our revenue in 2026? (asked by company B) | b | get_sales_summary | 6,034,950.00 | 6034950 | match |
| 13 | What was our average order value in October 2026? | a | show_dashboard | 25839.5 | 25839.5 | match |
| 14 | What was our revenue in October 2025, the month before November 2025? | a | show_dashboard | 23650.33 | 23650.33 | match |
| 15 | Which 3 cities brought the most revenue in October 2026, biggest first? | a | show_dashboard | Islamabad — PKR 163,495, Hyderabad — PKR 116,420, Rawalpindi — PKR 39,600 (tied with Faisalabad at 39,600) | Islamabad, Hyderabad, Faisalabad, Rawalpindi, Lahore | **MISMATCH** |
| 16 | What was our revenue in November 2026? (asked by company B) | b | show_dashboard | 543190 | 543190 | match |
