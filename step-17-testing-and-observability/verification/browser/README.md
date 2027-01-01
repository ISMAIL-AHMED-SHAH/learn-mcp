# Level 3: the screens in a real browser

2026-12-26, 02:08 to 02:15 (Karachi). The browser inside the Claude app, on claude.ai, with the live server connected as **Manager A**.

| # | Question | Screen | On the screen | Oracle | Result | Screenshot |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | What was our revenue in October 2026? | Sales chart | $516,790.00 from 20 orders | 516,790.00 | match | `a-1-revenue-october.png` |
| 3 | Which product had the highest revenue in 2026? | Sales chart | Office Chair, $2,312,500.00 | Office Chair (2,312,500.00) | match | `a-3-top-product.png` |
| 4 | Who were our top 3 customers by revenue in 2026? | Sales chart | Maryam Iqbal $769,975.00, Zainab Hussain $721,770.00, Sana Malik $715,100.00 | the same names, order and sums | match | `a-4-top-customers.png` |
| 5 | How many orders did we get in October 2025? | Orders table | 3 orders: 255 on October 1, 256 and 257 on October 31 | 3 (255, 256, 257) | match | `a-5-orders-october-2025.png`, `a-5-orders-october-2025-answer.png` |

The same day, 13:28 to 13:29, on claude.ai as **Manager B**:

| # | Question | Screen | On the screen | Oracle | Result | Screenshot |
| --- | --- | --- | --- | --- | --- | --- |
| 11 | How many orders did we get in October 2025? | Orders table | "No orders match", 0 orders. Company A has 3 | 0 | match | `b-11-orders-october-2025.png` |
| 12 | What was our revenue in 2026? | Sales chart | $6,034,950.00 from 250 orders | 6,034,950.00 | match | `b-12-revenue-2026.png` |

**Who did what.** claude.ai does not let an agent type or click in the Claude app's browser. So Ismail Ahmed signed in and sent the four questions, and Claude read the
page, compared the figures, read the console and took the screenshots. The live logs show the same four calls for this company, all `ok`: `get_sales_summary` three
times and `list_orders` once.

**Console.** No error message named our screens. There were nine "404" errors, which do not name their address. The one 404 that was still in the network list is
claude.ai's own, and the browser sent no request straight to our server. Four warnings per screen (`[MCP Apps] ... handler replaced`) come with each screen that
opens. They did no visible harm, and their cause was not looked into.

**Manager B.** Ismail Ahmed sent the two questions and took the two screenshots, and Claude read them. The live logs show the calls from company B, all `ok`.

**Not checked.** The console as Manager B. The buttons in the screens ("Show table", "Measure") were not pressed.
