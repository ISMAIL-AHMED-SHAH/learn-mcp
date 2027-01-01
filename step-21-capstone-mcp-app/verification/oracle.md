# The business oracle

The right answers, worked out **without the server**. `npm run oracle` compares them with what the server says.
Claude suggested the questions and wrote the comparison. The answers must be Ismail Ahmed's own, or the comparison proves only that the server agrees with itself.

**User a** is the admin of company A (sample data `grocery`, PKR). **User b** is the admin of company B (sample data `hardware`, USD).
Both companies have a product TAPE-48 and orders with the same numbers, so another company's answer would be noticed.

Do this **right after the sample data is loaded**, before anybody records a sale or an order, because questions 2, 3, 4, 10, 12 and 13 ask about the state now.

## The match rule

| Kind | Rule |
| --- | --- |
| money | The same to the cent. `1,234.50` and `1234.5` are the same |
| number | Exactly the same |
| list | The same product or supplier names in the same order, with a comma between them |

## The cases

Fill in **Answer** and **How I got it**. Leave no answer empty: the comparison refuses to start, and shows nothing.

| # | Question | User | Kind | Answer | How I got it |
| --- | --- | --- | --- | --- | --- |
| 1 | How many units did we sell in November 2026, all products together? | a | number | 741 | Filtered November and sold, added the change column, ignored the minus sign |
| 2 | How many rolls of TAPE-48 are in stock? | a | number | 19 | Added all stock changes for TAPE-48 |
| 3 | What is the whole stock worth, at the preferred supplier's cost? | a | money | 518383 | Stock x unit cost for each product, then added all products |
| 4 | How many products are at or below their reorder point? | a | number | 6 | Marked products with stock at or below the reorder point as 1, then added them |
| 5 | Which 3 products did we sell most from 1 October to 31 December 2026, in units, biggest first? | a | list, in order | UHT Milk 1 L, Iodised Salt 1 kg, Cooking Oil 5 L | Added units sold per product and picked the top 3 |
| 6 | What is the total of purchase order 7? | a | money | 363600 | Quantity x unit cost for both lines of order 7, then added them |
| 7 | By how much did damage change the stock, all products together? (a minus number) | a | number | -9 | Filtered reason = damaged and added the change column |
| 8 | How many cartons of MILK-1 were delivered in October 2026? | a | number | 240 | Filtered MILK-1, delivery and October |
| 9 | How many units did we sell in September 2026? | a | number | 0 | The data has no September rows |
| 10 | What are all open orders worth together (waiting, approved and sent)? | a | money | 561140 | Added the line totals of all open orders |
| 11 | By how much did sales change the stock of SUGAR-50 from 5 October to 2 November 2026, both days included? (a minus number) | a | number | -20 | Added SUGAR-50 sales from 5 October to 2 November |
| 12 | Which 2 suppliers have the most stock value, biggest first? | a | list, in order | Punjab Mills, Lucky Traders | Added stock value per supplier and picked the top 2 |
| 13 | How many rolls of TAPE-48 are in stock? (asked by company B) | b | number | 24 | Added all stock changes for TAPE-48 in company B's file |
| 14 | How many units did we sell in November 2026? (asked by company B) | b | number | 160 | Filtered company B's sales for November and added them |
| 15 | What is the total of purchase order 3? (asked by company B) | b | money | 840 | Quantity x unit cost for each line of order 3, then added them |
| 16 | By how much did we pay more than the usual cost for urgent purchases in December 2026? | a | money | 5640 | oracle-movements-a.csv: reason = urgent_purchase, December 2026. Extra = paid_total - (change x unit_cost from oracle-products-a.csv). TEA-1: 20400 - (12 x 1480) = 2640. OIL-5: 29500 - (10 x 2650) = 3000. Total = 5640. |

What they are for: sums over time (1, 14), the state now (2, 3, 4, 10, 12, 13), a ranking (5, 12), one order (6, 15), one reason (7, 8), an empty result (9),
date edges (11: there were sales on the first and on the last day), and two companies that must not mix (2 with 13, 1 with 14),
and the client's own question, what running out costs (16).

## How to work out an answer

Save the raw rows of each company as CSV files. The script lists rows and adds up nothing:

```powershell
node scripts/oracle-data.mjs <companyId of A> a --staging
node scripts/oracle-data.mjs <companyId of B> b --staging
```

Then use Excel:

- `oracle-movements-a.csv` has every change of stock: day, SKU, reason, change. Sold and damaged are minus numbers.
  - Stock of a product = the sum of `change` for its SKU. A PivotTable with `sku` in Rows and `change` in Values gives all of them.
  - Units sold = filter `reason` = sold and the days, then sum `change` and leave out the minus.
  - Urgent purchases = filter `reason` = urgent_purchase and the days. For each row: `paid_total` minus `change` x the usual cost from `oracle-products-a.csv`. Then add the rows.
- `oracle-products-a.csv` has the reorder point and the preferred supplier with its cost. Stock value = stock x cost, for each product. Running low = stock at or below the reorder point.
- `oracle-orders-a.csv` has every order line: quantity x cost = the line's total. Open orders are those that are waiting_approval, approved or sent.

Do not ask the server or Claude for an answer. The CSV files are in `.gitignore`.
