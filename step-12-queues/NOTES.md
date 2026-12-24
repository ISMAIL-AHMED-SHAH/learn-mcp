Live server: https://learn-mcp-step-12.ismailahmedshahpk.workers.dev/mcp

# Step 12: Background work with Queues

Route: On my own
Hours: about 4 in total (an estimate from the step's length, I did not track the time)

## What I built and how to run it

An admin can paste a CSV of past orders. The tool answers at once, and the orders are saved in the background.

| Tool | What it does |
| --- | --- |
| `bulk_import_orders` | Checks the file, puts its rows on a queue and returns an import ID |
| `get_import_status` | Rows imported, rows failed and why, and whether it has finished |

`QUEUES.md` explains the design, `SETUP.md` has the setup and deploy commands. In short: `npm ci`,
`npm run typecheck`, `npm test`, `npm run deploy`.

## My decisions

- **One row is one order with one product.** An order with three products is three rows, so three orders.
- **Only admins can import.** An import writes up to 1,000 orders and may set old prices.
- **`unit_price` is optional.** Old orders were sold at old prices. Without a price, today's catalog price is used.
- **The same file twice starts nothing new**, because an AI app may repeat a call.
- **Row numbers are those of a spreadsheet.** The header is row 1.
- **At most 1,000 rows and 100,000 characters**, because the text goes through the model.

## Isolation

- Every message carries the company and user from the verified token. A company column in the file is refused.
- The consumer reads the person's role again for every message. A test removes the user after the first message:
  its 50 rows stay, and the other 70 are refused.
- `npm test` on a local PostgreSQL 16 with pgvector: 206 of 206 passed in 18 files. Not run on Neon in this step.
- Eight bugs were planted in the new code, and the tests caught all eight.

## Live results

I imported a file of 8 rows in each app, in two different companies. Four rows in each file were bad on purpose.

| | Claude (company "Ismail") | ChatGPT (company "Ali") |
| --- | --- | --- |
| Imported | 4 (rows 2, 3, 6, 9) | 4 (rows 2, 3, 6, 9) |
| Failed | 4 (rows 4, 5, 7, 8) | 4 (rows 4, 5, 7, 8) |
| Orders in the company | 250, then 254 | 250, then 254 |
| Import recorded, then consumer finished | about 8 seconds | about 6 seconds |

- The database holds exactly those four orders for each import, and the company "Ismail" has nothing from ChatGPT's import.
- Both messages were saved at the first try. Afterwards both queues, also the dead-letter queue, were empty.
- ChatGPT's own summary lists a fifth accepted row, "Stapler x 1". That is wrong: the tool said 4, and no such order
  exists. The numbers and reasons from the tool are right, but the text an AI writes around them needs a check.

## If clients supported file uploads

Today the CSV travels inside the tool call, so the model reads and rewrites every row. With MCP's File Uploads
extension, `bulk_import_orders` would take no text. It would give the app a pre-signed address in Cloudflare R2,
under a key that starts with `org:<orgId>:`. The app would send the file there directly, and a queue message would
tell the consumer to read it in parts. The limit could then be much higher, and no row could be changed on the way.

## Known limitations

- That the same file twice starts nothing new is proved by the tests. I did not try it on the live server.
- A row with a wrong name must be sent again in a new file. The status says so.
- Two different files with the same orders in them add those orders twice. Only an identical file is recognised.

## Screenshots

- `claude.png`: the import being started in Claude, and its result with the failed rows
- `claude-status.png`: the same chat, asked again for the status
- `chatgpt.png`: the import in ChatGPT, then its status with the failed rows

## Practice

Practice:

## Reflection

1. **What I learned:** I learned that a big job does not have to finish inside one tool call. The tool puts the rows on a queue and answers at once, and the orders are saved in the background a few seconds later. I also learned that a queue can deliver the same message twice, so every row is marked as done together with its order, and a repeat adds nothing.

2. **What was hard, and how I got past it:** The hard part was the free plan again. All 10 Hyperdrive configs were used, so I could not deploy. I asked Cloudflare for a higher limit, and in the meantime we removed one enterprise config from step 08 that no company was using. In the test, ChatGPT also listed one order that was never saved, so I learned to trust the database and not only the summary.

3. **What I want to learn next:** I want to learn how to run a job whose steps must happen in order, and that can wait for something, like an approval. The next step is Cloudflare Workflows. I also want to see how an import would work if the file could be uploaded directly, and not pasted into the chat.
