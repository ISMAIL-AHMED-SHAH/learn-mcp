# Skills on this server, and what belongs in a tool instead

| Skill | Files | Who gets it |
| --- | --- | --- |
| `monthly-sales-review` | `src/skills/monthly-sales-review/` | Every company, word for word the same |
| `sales-dashboard` | `src/skills/sales-dashboard/` | Every company, word for word the same |
| `company-playbook` | Built by `src/skills.ts` from `public.company_playbooks` | Only the company it describes, once an admin has set one |

## What the SDK does, and what we decide

`@modelcontextprotocol/server/ext/skills` declares the extension, answers `skills/list`, `skills/get` and
`resources/read`, computes each file's SHA-256 digest and size, and checks every entry against the rules.
`src/skills.ts` decides which skills this caller may see, builds the playbook text, and sets the cache scope.

The extension has no version field. A client notices a change because a digest changes. The playbook's
digest is made from its settings, so changing a setting changes it. `metadata.version` in the shared
skill is only for people: raise it when you change the steps.

## Tool description or skill?

A tool description says what one tool does and what must hold on every call. An app that loads no
skills still reads it. A skill holds a procedure across several tools.

| Text | Where | Why |
| --- | --- | --- |
| Which blocks answer which question, all of it | Skill `sales-dashboard` | Spans six tools |
| The four most common choices of blocks | Both, on purpose | ChatGPT and the free Claude plan read no skills (step 10), so the short version stands in the description of `show_dashboard` |
| Order of calls for a monthly review, how long the report is | Skill | Spans four tools, and matters only for this job |
| Check a recommended discount against the policies | Skill | Links two tools |
| "To enter a new order use open_order_form" | Removed from `list_orders` | `open_order_form` already says when to use it |
| "For totals use get_sales_summary" | Stays in `list_orders` | Helps the model pick the right one of two similar tools on every call |
| Cite the document and line; say so when no policy covers it | Stays in `search_sales_policy` | Must hold on every call |
| "Do not call it again for the same order" | Stays in `create_order` | A safety rule for one tool |
| A target of null is not set, do not guess | Stays in `get_company_playbook` | Must hold with or without the skill |

`get_company_playbook` exists for apps that load no skills. They get the same facts through a tool.

## Did the app really use the skill?

Run `npx cf observability tail --worker learn-mcp-step-20` and ask the question. Each file an app reads
prints one line, with `"event":"skill_read"`, the skill and the file. The request itself shows up too. If
the request shows and no `skill_read` line does, the skill was not read. If nothing shows at all, check that
`observability` is on in `cloudflare.config.ts` and deployed: the tail stays empty without it.
