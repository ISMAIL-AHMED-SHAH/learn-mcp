# Changelog

What changes for the people and apps that use the server. The newest is first.

## 1.18.0 (not released yet)

**Removed. An app that calls these gets an error:**
- The tools `describe_schema` and `compare_designs`. They explained the database to a learner and are of no use to a sales team.
- Four questions of `answer_business_question`: `monthly_revenue`, `top_products`, `best_customers`, `orders_per_month`. `get_sales_summary` answers all four, with a chart.

**New:**
- Staging and production are apart, each with its own sign-in, data and secrets. An account of step 17 does not exist here.
- `/version` shows which version answered.

**Changed:**
- The server runs near the database in Singapore. The usual sales question took it about 1.5 seconds before, and takes about 0.05 seconds now.
