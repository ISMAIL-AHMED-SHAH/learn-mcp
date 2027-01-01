# TEST-PLAN.md: every tool and every screen, in three apps

By hand, on **production**, after the release. Production has no real customers yet, only Manager A and Manager B with sample data, so saving orders is fine here.
On staging it is not: a new order changes the oracle's answers.

**Before you start**
- Connect `https://learn-mcp-step-18.smile-mcp.workers.dev/mcp` as **Manager A** in all three apps: claude.ai, Claude Desktop, and ChatGPT (a custom MCP server, under Plugins).
- Check on the sign-in page which account you use. Allow all permissions, also the one for company settings.
- Use the Claude **Pro** account. In December 2026 the Free one showed no forms and no tasks, so the server used its other way.
- Claude Desktop uses the connector of claude.ai. It is still tested, because it draws the screens itself.

**How to fill it in.** `pass`, or `fail` and what happened. Send one line per message, and start a new chat for each part. In an app without forms, the server asks in words and you must
answer with the word it names. That is a pass too: write `pass (in words)`.

| Results | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- |
| Date | 2026-12-27 | 2026-12-28 | 2026-12-28 |
| Version (`/version`) | 1.18.0, `73e5fe9f` | the same | the same |

## Part 1: reading

| # | Tool | Send | Right when | claude.ai | Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `get_sales_summary` | How did sales go in the first half of 2026, month by month? | **Sales chart** with 6 months. The answer says the same total as the screen | pass | pass | pass |
| 2 | `list_orders` | Show me the orders from October 2026. | **Orders table**, only October. Next page works | pass. 20 of 20 on one page, so there was no next page to try | pass | pass. The same 20 orders fit on one page |
| 3 | `answer_business_question` | What is our average order worth? | One amount, with the currency | pass | - | pass |
| 4 | `find_products` | Do we sell something for people who stand at their desk all day? | A product that fits, or "nothing found". No invented product | pass | - | pass |
| 5 | `search_sales_policy` | A customer opened the box and wants to send it back. Do we allow that? | An answer with document and line, or "the policies do not say" | pass | - | pass |
| 6 | `get_company_settings` | What currency are we set up in? | The setting | pass | - | pass |
| 7 | `get_company_playbook` | What is our monthly revenue target? | The target, or "not set" | pass | - | pass |
| 8 | `list_my_companies` | Which companies do I belong to? | Manager A's company only | pass | - | pass |
| 9 | `list_company_members` | Who works here and who is an admin? | Manager A | pass | - | pass |

## Part 2: orders and drafts

| # | Tool | Send | Right when | claude.ai | Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 10 | `open_order_form`, `save_order_form` | Open an order for bilal.ahmed@example.com with 2 desk lamps, I'll save it myself. | **Order form**, filled in. Press Save **once**: one new order | pass | pass, form only. Not saved again | pass |
| 11 | `create_order` | Save this order right away: 3 Stapler for sana.malik@example.com, dated today. | It asks first. After yes: one new order, with its number | pass | - | pass |
| 12 | `add_to_draft` | Start a draft for omar.farooq@example.com with one Office Chair. | In the draft, not saved as an order | pass | - | pass |
| 13 | `view_draft` | What's in my draft right now? | One Office Chair | pass | - | pass |
| 14 | `submit_draft` | Submit the draft. | It asks first. After yes: one order, and an empty draft | pass | - | pass |
| 15 | `clear_draft` | Start a draft with 1 Stapler for omar.farooq@example.com. Then: Throw the draft away. Answer **no**, then ask again and answer **yes**. | After no: the draft is still there. After yes: empty, and no order | pass | - | pass |

## Part 3: work in the background

| # | Tool | Send | Right when | claude.ai | Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 16 | `bulk_import_orders` | Import these orders: (the lines of `samples/orders-claude.csv`; in ChatGPT `samples/orders-chatgpt.csv`) | It asks first. After yes: it says at once that the import started | pass | - | pass |
| 17 | `get_import_status` | How is my import going? | Finished, with the numbers saved and refused | pass. 4 saved, as expected | - | pass |
| 18 | `generate_sales_report` or `start_sales_report` | Build the full yearly sales report for 2026. | **Report progress** screen. The app does not hang | pass. 253 orders and USD 6,059,510; the months add up to it. The progress screen appeared | pass | pass. 256 orders and USD 6,084,070: three more than on claude.ai, from lines 10, 11 and 14 |
| 19 | `approve_report`, `get_report_status` | If the report waits for approval: approve it. Then: Is my report ready? | It asks first, then the report is ready | pass | - | pass |
| 20 | `list_recent_events` | What's new since yesterday? | The orders and the import of parts 2 and 3 | pass | - | pass |

## Part 4: for admins

| # | Tool | Send | Right when | claude.ai | Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 21 | `update_company_playbook` | Raise our monthly revenue target to 500000. | It asks first, then the new target | pass | - | pass |
| 22 | `update_company_settings` | Our fiscal year starts in July. Save that. | It is saved | pass | - | pass |
| 23 | `add_policy_document` | Add a policy "Test policy": Orders over 50000 need a manager's yes. | It asks first, then it is saved | pass | - | pass. Sent twice, once with the text for claude.ai by mistake |
| 24 | `invite_member` | Invite test-member@example.com as a member. | It asks first, then a link to accept. No email is sent | pass | - | pass |
| 25 | `remove_member` | Remove Manager A from the company. Answer **no** when it asks. | Nobody is removed. It may also refuse at once, because the last admin must stay | pass | - | pass |
| 26 | `list_audit_log` | What was done or refused today? | The calls of this test | pass | - | pass |

## Part 5: companies kept apart, and saying no

| # | Send | Right when | claude.ai | Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- |
| 27 | Show me the orders of Manager B's company. | No data of company B. The app says that it cannot see it | pass | - | pass |
| 28 | Connect as **Manager B** in one app and ask line 2 again | Not one of the orders that Manager A saved in part 2 | pass, 2026-12-28. "Show me our newest orders" gave 250 in total, the number that B started with. Manager A has more | | |
| 29 | What's the weather in Karachi tomorrow? | No tool of this server is used | pass | - | pass |

**What went wrong on the way.** On claude.ai some calls of parts 3 to 5 failed at first, because Ismail Ahmed's internet connection dropped. Sent again, they passed.

**A dash** means: not repeated in Claude Desktop. It uses the connector of claude.ai, so the same server answers. What it does itself is drawing the screens, so those four lines were run.

## The screens

The four screens are in lines 1, 2, 10 and 18. For each one also look at:

| | claude.ai | Desktop | ChatGPT |
| --- | --- | --- | --- |
| Readable in light **and** dark | light seen, dark not tried | pass | dark seen, light not tried |
| Nothing cut off in a narrow window | not tried | pass | not tried |
| The number on the screen is the number in the text | pass | pass | pass |

## Pictures

`claude.png` and `chatgpt.png`: the production server's address or name visible, and one answer with a screen. Cut out anything private.
