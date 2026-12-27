# Level 3: the screens in a real browser, on staging

2026-12-27, 06:23 to 06:26 (Karachi). The browser inside the Claude app, on claude.ai, with staging connected as **Manager A**.

| # | Question | Screen | On the screen | Oracle | Result | Screenshot |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | What was our revenue in October 2026? | Sales chart | $516,790.00 from 20 orders | 516,790.00 | match | `a-1-revenue-october.png` |
| 3 | Which product had the highest revenue in 2026? | Sales chart | Office Chair, $2,312,500.00 | Office Chair (2,312,500.00) | match | `a-3-top-product.png` |
| 4 | Who were our top 3 customers by revenue in 2026? | Sales chart | Maryam Iqbal $769,975.00, Zainab Hussain $721,770.00, Sana Malik $715,100.00 | the same names, order and sums | match | `a-4-top-customers.png` |
| 5 | How many orders did we get in October 2025? | Sales chart (in step 17 it was the orders table) | 3 orders | 3 | match | `a-5-orders-october-2025.png` |

As **Manager B**: not done yet.

**Who did what.** Ali was signed in and sent the questions. Claude read the page, compared the figures, read the console and took the screenshots.

**It was staging.** Only company A of staging has orders in October 2025. Production has none.

**Console.** No message names our server or screens. There are "404" errors without an address, and four warnings per screen (`[MCP Apps] ... handler replaced`), as in step 17.

**What Claude noticed in the chat.** It asked if the currency is right, because 18,500 US dollars is a lot for an office chair. The sample prices are made up, and a new company has
USD until an admin changes it. It is not a mistake of the server.

**Not checked.** The orders table, the order form and the report screen: they are in `TEST-PLAN.md`. The buttons in the screens were not pressed.
