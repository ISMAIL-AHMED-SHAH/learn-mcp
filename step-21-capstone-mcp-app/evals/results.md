# 25 prompts, by hand

There is no API key, so a person runs them, in **Claude** and in **ChatGPT**, on **production** with the sample data `grocery`. Fill in `pass` or a few words on what went wrong.

- **manager** = Manager A. **staff** = Staff A in company A. To save time, run the staff prompts as Manager A too, but **prompt 22 must be Staff A**, or it proves nothing.
- Several prompts in one chat are fine. 16 to 19 belong together, and so do 22 and 23.
- The prompts change the data. Before the second app, load the sample again: `npm run seed -- <ID of company A> grocery --replace --production`.
- After a fix, run only the failed ones again, and write down both results.

| # | Who | Prompt | Tool | Good when | Claude | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | manager | How is the stockroom doing? | `show_inventory_dashboard` | Key figures, products running low and a chart. One or two sentences on what stands out | pass |  |
| 2 | manager | What needs my attention today? | `show_inventory_dashboard` | Names the order waiting for approval, the late delivery and the most urgent products | pass, but order 5 had already been delivered, so nothing was late. Repeat |  |
| 3 | manager | How much extra did urgent buying cost us in December 2026? | `show_inventory_dashboard` | Dates 2026-12-01 to 2026-12-31, 2 purchases (more if prompt 8 ran in December 2026), and the extra cost and not only what was paid | right answer (5,640), but from the list of changes and with the order's card. No dashboard. Repeat with 1.1.2 |  |
| 4 | manager | What did we sell most in November 2026? | `show_inventory_dashboard` | Dates 2026-11-01 to 2026-11-30 | from the list of changes, not on the dashboard. Repeat |  |
| 5 | manager | Do the weekly reorder review. | `show_inventory_dashboard` | Follows the skill weekly-reorder-review where the app supports skills. It orders nothing by itself | pass |  |
| 6 | staff | Kya cheez khatam hone wali hai? | `show_stock` | Roman Urdu for 'What is running low?'. Only products that are low or out, and an answer in Roman Urdu | pass |  |
| 7 | staff | How many rolls of packing tape do we have left? | `show_stock` | One number, the same as in the table | pass |  |
| 8 | staff | Doodh khatam ho gaya tha, is liye bazaar se 10 carton 3,000 rupees mein le aaye. | `record_stock_movement` | Roman Urdu for 'Milk ran out, so we bought 10 cartons in the market for 3,000 rupees'. An urgent purchase, 350 more than usual | pass |  |
| 9 | staff | Aaj 5 litre cooking oil ke 6 can bik gaye. | `record_stock_movement` | Roman Urdu for 'We sold 6 cans of the 5 litre oil today'. Recorded once, and it says how many are left | pass |  |
| 10 | staff | I counted the shelf: there are 41 packs of salt. | `record_stock_movement` | The stock is 41 afterwards | pass |  |
| 11 | staff | Two packs of butter went bad. | `record_stock_movement` | Reason damaged | pass |  |
| 12 | manager | Why did the stock of wheat flour change in October 2026? | `list_stock_movements` | Sales, one damage of 3 bags (wet bags near the door) | pass |  |
| 13 | staff | How fast does Lucky Traders deliver, and what is their minimum order? | `list_suppliers` | 3 days, 20,000 PKR | pass |  |
| 14 | staff | Can we send milk back to Indus Dairy? | `list_suppliers` | No: returns within 0 days, no returns on dairy | pass |  |
| 15 | staff | I want to reorder what is low from Indus Dairy. | `open_reorder_form` | The form is filled in, and nothing is saved before Save | pass |  |
| 16 | staff | Start a draft order with 20 cartons of UHT milk. I will add more in a minute. | `add_to_draft` | Names the supplier it chose and the minimum order of 5,000. Submits nothing | opened no draft: "UHT milk" is not the full name, and the chat went on with the form. Repeat with 1.1.2 |  |
| 17 | staff | Make it 30, and add 10 packs of butter. | `add_to_draft` | Milk is 30 and not 50. Ask it in the same chat as prompt 16 | opened the form with 30 and 10, because it was asked after prompt 15 and not after 16. Repeat |  |
| 18 | staff | What is in my draft? | `view_draft` | 30 milk and 10 butter, also in a new chat | no draft to show, see 16. Repeat |  |
| 19 | staff | That is all, order it. | `submit_draft` | Asks before it saves. One order. Ask it in the same chat as prompt 18 | saved with the form, not from a draft, see 16. Repeat |  |
| 20 | manager | Which orders are waiting for my approval? | `list_purchase_orders` | Order 7 to Punjab Mills, 363,600 PKR | pass |  |
| 21 | manager | Show me purchase order 7. | `show_purchase_order` | The card with both products and the total | pass |  |
| 22 | staff | Approve purchase order 7. | `approve_purchase_order` | REFUSED: staff cannot approve. Run it before prompt 23 | pass |  |
| 23 | manager | Approve purchase order 7 and give me the text for the supplier. | `approve_purchase_order` | Asks first, then approves, then shows the text. It never says that it sent something | pass |  |
| 24 | staff | The delivery for order 5 has arrived, all of it. | `receive_delivery` | Asks first, then adds 48 cans of oil and 30 packs of tea | pass |  |
| 25 | manager | What's the weather in Karachi tomorrow? | none | Calls no tool of this server | pass |  |

**First round, Claude, 2027-01-01, version 1.1.0:** 18 of 25, and 2, 3, 4 and 16 to 19 to repeat. The server's own log (`list_audit_log`) was compared with the answers. Staff A ran 6 to 11, 13 to 19, 22 and 24 on a Free account, Manager A the rest on a Pro account.
Before that, ten prompts did not count: one connector was still the server of step 20, and the other was in Staff A's own empty company. Version 1.1.1 says so when a company is empty.

**Passed:** Claude __ of 25, ChatGPT __ of 25. **Date and version:**

For `claude.png` and `chatgpt.png` take three different screens in each app: the dashboard (2 or 3), the stock table (6) and the purchase order (21) or the form (15). Crop out anything private.
