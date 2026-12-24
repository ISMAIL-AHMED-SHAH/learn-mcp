Live URL: https://learn-mcp-step-08.ismailahmedshahpk.workers.dev/mcp

Route: On my own

Hours: about 7 in total (an estimate from the step's length, I did not track the time)

# Step 08: search by meaning with pgvector

## Retrieval results
| Run | Threshold | Found in top three | Correct abstentions |
| --- | --- | --- | --- |
| Test embedder (CI) | 0.2 | 10/10 | 2/2 |
| bge-m3 (real, Workers AI) | 0.5 | 10/10 | 2/2 |

I chose 0.5 because every cut-off from 0.30 to 0.70 scored 10/10 and 2/2 on the real model, so 0.5 sits in the middle of the safe band. The weakest off-topic question (wine with salmon) scored 0.299 and the weakest correct answer scored 0.726, so there is room on both sides. Above 0.75 the search starts losing correct answers (6/10).
The set has only two off-topic questions and both are far from the policies. A question close to the policies, such as employee parking, could land near the threshold, so I also tried it by hand: the server abstained in both Claude and ChatGPT.

Product codes: by meaning 3/3 and by words 3/3, so search by words would not have helped. I did not build hybrid search.
Products use the same 0.5 threshold. "Something for tired feet" returned Standing Desk Mat (0.677) first, but also Office Chair at 0.515, which is not relevant. The model ignored it. With a product question set I would probably raise the product threshold to 0.55 or 0.6.

## Isolation
Passages, documents and product vectors are under forced row-level security, and every query also filters by org_id. test/tenancy/search.spec.ts gives three companies the same rules with different tags and checks the search three ways: as the connector role, with row-level security bypassed (query filter alone), and with no filter at all (row-level security alone). The planted bugs policy-filter-removed, product-filter-removed, never-abstains and document-admin-check-removed are all caught on Neon.
In the live apps the same question gives different answers: Claude (company 2) says new customers get at most 5%, ChatGPT (company 1) says 10%, each citing discounts.md line 2.


## Index and cost
Measured on a local Postgres 16 with pgvector 0.8.1 and 1,000 random vectors (not on Neon):
table 5.9 MB, HNSW index 8.2 MB, about 14 MB in total. With 12 passages `EXPLAIN` shows a
sequential scan (exact, and fast enough). With 1,000 rows it used the HNSW index.
HNSW is approximate and filters by company afterwards, so the search turns on iterative scans.

Workers AI bge-m3: $0.012 per million input tokens (1,075 neurons), 10,000 neurons free per day.
1,000 passages of about 40 tokens each are about 43 neurons (estimate).

## Difference from the step README
Uses `wrangler` and `wrangler.jsonc`, not `cf` and `cloudflare.config.ts`.

## Screenshots
- claude.png: cited answer (5%, discounts.md line 2) and an abstention (employee parking)
- chatgpt.png: cited answer (10%, discounts.md line 2)
- claude2.png, chatgpt2.png: find_products returns Standing Desk Mat; chatgpt2.png also shows the abstention in ChatGPT (employee parking)


## Reflection

### 1. What I learned

- I learned that semantic search converts text into numbers (embeddings) and measures how close two vectors are using cosine similarity.
- The system should give an answer only when it finds a sufficiently relevant passage. Otherwise, it should abstain. The threshold decides this, and it should be selected through evaluation rather than guesswork.
- Row-Level Security (RLS) must also be applied to vector tables. Tests help confirm that one company's search cannot return another company's passages.
- I learned the difference between using a fake embedder for tests and a real embedding model for evaluation.

### 2. What was difficult and how I solved it

- Neon's WebSocket connection kept breaking on the office network, causing long isolation tests to fail. I solved this by running the tests in smaller groups and creating a `--quick` baseline for testing planted bugs.
- Claude Desktop was not showing the sign-up option for Company 2 because Chrome still had the ChatGPT login cookie. I fixed this by deleting that site's cookie.
- ChatGPT initially answered the product search question using its own knowledge instead of calling the tool. I solved this by mentioning the tool's name in the request.
- Cloudflare's verification code email was in the Trash folder.
- The Filesystem connector in Claude Desktop kept getting stuck while writing files, so I used PowerShell instead.

### 3. What I want to learn next

- Create a separate evaluation set for products and choose the right threshold for them.
- Build hybrid search using PostgreSQL full-text search, especially for codes like SKUs.
- Learn how to split long documents into chunks instead of using fixed rules.
- Move to the next step: MCP Apps (tools with a visual interface).
