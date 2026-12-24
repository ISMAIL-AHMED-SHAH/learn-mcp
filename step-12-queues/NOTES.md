Live server: not deployed yet (it will be https://learn-mcp-step-12.ismailahmedshahpk.workers.dev/mcp)

# Step 12: Background work with Queues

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

## If clients supported file uploads

Today the CSV travels inside the tool call, so the model reads and rewrites every row. With MCP's File Uploads
extension, `bulk_import_orders` would take no text. It would give the app a pre-signed address in Cloudflare R2,
under a key that starts with `org:<orgId>:`. The app would send the file there directly, and a queue message would
tell the consumer to read it in parts. The limit could then be much higher, and no row could be changed on the way.

## Known limitations

- A row with a wrong name must be sent again in a new file. The status says so.
- Two different files with the same orders in them add those orders twice. Only an identical file is recognised.

## Practice

Practice:

## Reflection

1. **What I learned:**

2. **What was difficult:**

3. **What I want to learn next:**
