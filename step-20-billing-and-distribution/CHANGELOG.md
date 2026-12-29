# Changelog

What changes for the people and apps that use the server. The newest is first.

## 1.20.1 (2026-12-29)

**Changed:**
- A report or an import that needs more units than the company has left is refused at once. Before, the server asked for a yes first and refused after it. The live test showed this.

## 1.20.0 (2026-12-28)

**New:**
- Every company has a plan with a monthly limit in units: Free 100, Pro 3,000, Team 15,000. A tool call costs 1 unit, an import 1 for every 10 rows, a sales report 25 for each year.
- `get_my_plan`: the plan, the units used and when counting starts again, with a small screen. It is free.
- `upgrade_plan`: opens Stripe's payment page, for owners and admins. Test mode only.
- The page `/billing`, for apps that cannot open a link.

**Changed:**
- At the limit, every tool except these two answers "Monthly limit reached" and does nothing.
- `start_sales_report` and `generate_sales_report` ask first when the report takes 20% or more of the monthly limit.
- Every tool has a title.
- This server has its own sign-in and data. An account of step 19 does not exist here.

## 1.19.0 (2026-12-28)

**New:**
- `show_dashboard`: one screen that answers a whole question, made of 1 to 4 blocks. Buttons show the period before and after.
- `get_sales_summary` can also group by `city` and `category`, with a chart.
- A skill `sales-dashboard`: which blocks fit which question.

**Removed. An app that calls these gets an error:**
- Two questions of `answer_business_question`: `revenue_by_city` and `revenue_by_category`. `get_sales_summary` answers both now.

**Changed:**
- The skill `monthly-sales-review` is 2.0.0 and shows one dashboard, not three charts.
- The four older screens look the same but are built from one shared library.
- This server has its own sign-in and data. An account of step 18 does not exist here.

## 1.18.0 (2026-12-27)

**Removed. An app that calls these gets an error:**
- The tools `describe_schema` and `compare_designs`. They explained the database to a learner and are of no use to a sales team.
- Four questions of `answer_business_question`: `monthly_revenue`, `top_products`, `best_customers`, `orders_per_month`. `get_sales_summary` answers all four, with a chart.

**New:**
- Staging and production are apart, each with its own sign-in, data and secrets. An account of step 17 does not exist here.
- `/version` shows which version answered.

**Changed:**
- The server runs near the database in Singapore. The usual sales question took it about 1.5 seconds before, and takes about 0.05 seconds now.
