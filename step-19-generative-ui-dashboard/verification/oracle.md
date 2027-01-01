# The business oracle

The right answers, worked out **without the server**. `npm run oracle` compares them with what the server says.
Claude suggested the questions and wrote the comparison. The answers are Ismail Ahmed's own. Answers 1 to 12 are from step 17: this server gets the same sample data and the same
seven orders, so they must hold here too. Questions 13 to 16 are new. They ask the dashboard.

**User a** is the admin of company A: the seed data and the seven orders of `samples/oracle-company-a.csv`.
**User b** is the admin of company B: the seed data only. So the same question has another answer in each company.

## The match rule (proposed by Claude, no objection from Ismail Ahmed)

| Kind | Rule |
| --- | --- |
| money | The same to the cent. `1,234.50` and `1234.5` are the same |
| number | Exactly the same |
| text | The same name. Upper and lower case do not matter |
| list | The same names in the same order, with a comma between them |

## The cases

Fill in **Answer** and **How I got it**. Leave no answer empty: the comparison refuses to start, and shows nothing.

| # | Question | User | Kind | Answer | How I got it |
| --- | --- | --- | --- | --- | --- |
| 1 | What was our revenue in October 2026? | a | money | 516,790.00 | Excel, file A: filter October 2026, sum of quantity x unit price |
| 2 | How many orders did we get in October 2026? | a | number | 20 | Excel, file A: October 2026, each order_id once |
| 3 | Which product had the highest revenue in 2026? | a | text | Office Chair | PivotTable: 2026, product, sum (2,312,500.00) |
| 4 | Who were our top 3 customers by revenue in 2026, biggest first? | a | list, in order | Maryam Iqbal, Zainab Hussain, Sana Malik | PivotTable: 2026, customer, sum (769,975.00, 721,770.00, 715,100.00) |
| 5 | How many orders did we get in October 2025, with its first and last day? | a | number | 3 | Excel, file A: orders 255, 256, 257 |
| 6 | What was our revenue in November 2025? | a | money | 16,799.54 | Excel, file A: filter November 2025, sum |
| 7 | What was our revenue in December 2024? | a | money | 0 | Excel, file A: no order in that month |
| 8 | What is our average order value, over all orders? | a | money | 23,645.91 | 6,076,999.67 divided by 257 orders |
| 9 | How much have we sold in Electronics, over all orders? | a | money | 2,291,899.82 | Excel, file A: filter Electronics, sum |
| 10 | How many Staplers have we sold, over all orders? | a | number | 141 | Excel, file A: filter Stapler, sum of quantity |
| 11 | How many orders did company A get in October 2025? (asked by company B) | b | number | 0 | Excel, file B: no date in 2025 |
| 12 | What was our revenue in 2026? (asked by company B) | b | money | 6,034,950.00 | Excel, file B: sum of 2026 |
| 13 | What was our average order value in October 2026? | a | money | 25839.5 | Excel, file A: sum divided by orders |
| 14 | What was our revenue in October 2025, the month before November 2025? | a | money | 23650.33 | Excel, file A: sum of the filter data by month |
| 15 | Which 2 cities brought the most revenue in October 2026, biggest first? | a | list, in order | Islamabad, Hyderabad | Excel, file A: PivotTable, city, sum of revenue (163,495 and 116,420) |
| 16 | What was our revenue in November 2026? (asked by company B) | b | money | 543190 | sum of November 2026 |

**Question 15 was changed after the first run** (2026-12-28, 15 of 16). It asked for 3 cities, but the dashboard sends 5, so it could never match. Ismail Ahmed's own table also showed that Rawalpindi and
Faisalabad are equal in third place (39,600 each), so "the top 3" has no single right answer. Now it asks for the first 2. Ismail Ahmed's figures are the same as before.

What each one is for: a money total (1, 6, 9), a ranking (3, 4), a date edge (5: orders on the first and the last day,
and one day outside on each side; 6: the first and the last day of November), an empty result (7), an average (8), and
two companies that must not mix (11, 12). Company A has orders in October 2025 and company B has none, so any other
answer than B's own number in 11 is a leak. The new ones test the dashboard: a KPI (13), the period it compares with (14), a ranking that is new in this step (15), and
company B's own dashboard (16).

## How to work out an answer

**In a spreadsheet.** In Neon's SQL editor, on the branch `step-19`, list the order lines of one company, save them as CSV and open the file in
Excel. The query only lists rows. It works out nothing, so the sums are yours: the value of a line is quantity times unit price.

```sql
select o.id as order_id, o.order_date, c.name as customer, c.city, p.name as product, k.name as category, i.quantity, i.unit_price
from orders o
join customers c on c.org_id = o.org_id and c.id = o.customer_id
join order_items i on i.org_id = o.org_id and i.order_id = o.id
join products p on p.org_id = i.org_id and p.id = i.product_id
join categories k on k.org_id = p.org_id and k.id = p.category_id
where o.org_id = '<companyId>'
order by o.order_date, o.id;
```

Without Neon's website, `node scripts/order-lines.mjs <companyId> order-lines-a.csv --production` saves the same rows as a CSV file.

An order can have more than one line. So for "how many orders", count each `order_id` once.

**Or with your own SQL**, there or with `node scripts/query.mjs <companyId> "select ..." --production`. Put the company in every query and every join, as
above: the owner's connection sees all companies. Do not copy a query from `src/questions.ts` or `src/sales.ts`, and do not ask the
server or Claude for an answer.

Cases 5, 6 and 7 can also be done by hand from the CSV file with the seven orders, because company A's other orders are all in 2026.

Do this after the seven orders are imported and before anybody saves a new order, because a new order changes the answers.
