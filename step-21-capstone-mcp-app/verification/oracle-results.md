# The oracle compared with the server

2026-12-31 21:54 UTC. **16 of 16 match.** Made by `npm run oracle`.
A planted wrong answer, one cent too much, was caught.

| # | Question | As user | Tool | Oracle | Server | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | How many units did we sell in November 2026, all products together? | a | show_inventory_dashboard | 741 | 741 | match |
| 2 | How many rolls of TAPE-48 are in stock? | a | show_stock | 19 | 19 | match |
| 3 | What is the whole stock worth, at the preferred supplier's cost? | a | show_inventory_dashboard | 518383 | 518383 | match |
| 4 | How many products are at or below their reorder point? | a | show_stock | 6 | 6 | match |
| 5 | Which 3 products did we sell most from 1 October to 31 December 2026, in units, biggest first? | a | show_inventory_dashboard | UHT Milk 1 L, Iodised Salt 1 kg, Cooking Oil 5 L | UHT Milk 1 L, Iodised Salt 1 kg, Cooking Oil 5 L | match |
| 6 | What is the total of purchase order 7? | a | show_purchase_order | 363600 | 363600 | match |
| 7 | By how much did damage change the stock, all products together? (a minus number) | a | list_stock_movements | -9 | -9 | match |
| 8 | How many cartons of MILK-1 were delivered in October 2026? | a | list_stock_movements | 240 | 240 | match |
| 9 | How many units did we sell in September 2026? | a | show_inventory_dashboard | 0 | 0 | match |
| 10 | What are all open orders worth together (waiting, approved and sent)? | a | show_inventory_dashboard | 561140 | 561140 | match |
| 11 | By how much did sales change the stock of SUGAR-50 from 5 October to 2 November 2026, both days included? (a minus number) | a | list_stock_movements | -20 | -20 | match |
| 12 | Which 2 suppliers have the most stock value, biggest first? | a | show_inventory_dashboard | Punjab Mills, Lucky Traders | Punjab Mills, Lucky Traders | match |
| 13 | How many rolls of TAPE-48 are in stock? (asked by company B) | b | show_stock | 24 | 24 | match |
| 14 | How many units did we sell in November 2026? (asked by company B) | b | show_inventory_dashboard | 160 | 160 | match |
| 15 | What is the total of purchase order 3? (asked by company B) | b | show_purchase_order | 840 | 840 | match |
| 16 | By how much did we pay more than the usual cost for urgent purchases in December 2026? | a | show_inventory_dashboard | 5640 | 5640 | match |
