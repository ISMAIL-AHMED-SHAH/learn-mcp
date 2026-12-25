# The business oracle

The right answers, worked out **without the server**. `npm run oracle` compares them with what the server says.
Claude suggested the questions and wrote the comparison. The answers are Ali's own.

**User a** is the admin of company A: the seed data and the seven orders of `samples/oracle-company-a.csv`.
**User b** is the admin of company B: the seed data only. So the same question has another answer in each company.

## The match rule (proposed, Ali decides)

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
| 1 | What was our revenue in October 2026? | a | money |  |  |
| 2 | How many orders did we get in October 2026? | a | number |  |  |
| 3 | Which product had the highest revenue in 2026? | a | text |  |  |
| 4 | Who were our top 3 customers by revenue in 2026, biggest first? | a | list, in order |  |  |
| 5 | How many orders did we get in October 2025, with its first and last day? | a | number |  |  |
| 6 | What was our revenue in November 2025? | a | money |  |  |
| 7 | What was our revenue in December 2024? | a | money |  |  |
| 8 | What is our average order value, over all orders? | a | money |  |  |
| 9 | How much have we sold in Electronics, over all orders? | a | money |  |  |
| 10 | How many Staplers have we sold, over all orders? | a | number |  |  |
| 11 | How many orders did company A get in October 2025? (asked by company B) | b | number |  |  |
| 12 | What was our revenue in 2026? (asked by company B) | b | money |  |  |

What each one is for: a money total (1, 6, 9), a ranking (3, 4), a date edge (5: orders on the first and the last day,
and one day outside on each side; 6: the first and the last day of November), an empty result (7), an average (8), and
two companies that must not mix (11, 12). Company A has orders in October 2025 and company B has none, so any other
answer than B's own number in 11 is a leak.

## How to work out an answer

With your own SQL on the `step-17` branch, in Neon's SQL editor or with the read-only script:

```powershell
node scripts/query.mjs <companyId> "select ..." --production
```

The four tables: `orders` (`id`, `customer_id`, `order_date`), `order_items` (`order_id`, `product_id`, `quantity`,
`unit_price`), `products` (`id`, `name`, `category_id`), `customers` (`id`, `name`, `email`), and `categories`
(`id`, `name`). An order's value is quantity times unit price, added up over its lines. Write the query yourself:
do not copy one from `src/questions.ts` or `src/sales.ts`, and do not ask the server or Claude for the answer.
Cases 5, 6 and 7 can be done by hand from the CSV file, because company A's only other orders are in 2026.

Do this after the seven orders are imported and before anybody saves a new order, because a new order changes the answers.
