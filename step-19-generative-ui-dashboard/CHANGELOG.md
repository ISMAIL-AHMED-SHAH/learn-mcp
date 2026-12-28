# Changelog

What changes for the people and apps that use the server. The newest is first.

## 1.19.0 (not live yet)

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
