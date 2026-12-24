Live server: https://learn-mcp-step-10.ismailahmedshahpk.workers.dev/mcp

# Step 10: Skills over MCP

Route: On my own
Hours: about 5.5 in total (an estimate from the step's length, I did not track the time)

## What I built and how to run it

The Step 09 server now also delivers skills. A skill is a set of written instructions that the app loads only when the job needs it.

| Skill | Who gets it | What it holds |
| --- | --- | --- |
| `monthly-sales-review` | Every company, the same text | The order of the tool calls, and the report format |
| `company-playbook` | Only that company | Its targets, product terms and sign-off steps, built from the database on each request |

Two new tools go with them: `get_company_playbook` (any member) and `update_company_playbook` (admins only).

Setup, deploy and seeding commands are in `SETUP.md`. `SKILLS.md` lists what belongs in a tool and what belongs in a skill. In short: `npm ci`, `npm run typecheck`, `npm test`, `npm run deploy`.

## My decisions

- **The playbook is also a tool.** Not every app loads skills, so `get_company_playbook` gives the same facts to an app that does not.
- **The shared skill holds no company's data.** It tells the model which tools to call, and the tools return the company's own numbers.
- **Playbook text is treated as data.** An admin types it, so it is length-limited and quoted, not mixed in as instructions.
- **Skill answers are never cached as public.** They are marked `private` with a cache time of 0.
- **I turned on Workers logs**, with the query string hidden. Without them I could not tell whether an app had read a skill.

## Isolation

- `company_playbooks` has forced row-level security, and the company comes only from the verified token.
- `npm test` on a local PostgreSQL 16 with pgvector: 131 of 131 passed in 13 files. GitHub CI passed too. I did not run the suite on Neon in this step.
- Four bugs were planted in the playbook and skills code, and the tests caught all four. The older planted bugs were not run again.
- The live `/mcp` answers 401 without a token.
- Live check with two companies and the same question:

| | Claude | ChatGPT |
| --- | --- | --- |
| Monthly revenue target | 500,000, met | 600,000, missed by 56,810 |
| Discount sign-off | Above 5%: Sales Manager | Above 10%: Finance Head |

- Both companies have the same demo sales data, so November shows 543,190 from 20 orders in both. The target and the sign-off show that they are separate, not the sales.
- Both of these companies are called "Ali's company", but they are two sign-ups with different company IDs. The logs show each app reached only its own.

## Client support (checked on 24 December 2026)

| App | Did it read the skill? | How I know |
| --- | --- | --- |
| claude.ai, paid plan | Yes | The chat says "Used the Monthly sales review skill", and the logs show both of its files being read |
| Claude, free plan | No | The logs show tool calls only, and no skill request |
| ChatGPT | No | The logs show tool calls only, and no skill request |

- Anthropic lists skills from connectors as a beta that is [on by default for Pro, Max and Ultra](https://claude.com/changelog/mcp-servers-now-deliver-skills), and says the Claude Desktop app does not load them. The plan is the likely reason the free account skipped the skill, but I did not prove it.
- OpenAI's support team says ChatGPT [does not read a custom connection's skills live](https://community.openai.com/t/support-skills-over-mcp-on-custom-plugin/1394917).
- No app read the `company-playbook` skill in my tests. Each one got the playbook through the tool.

## What differs between Claude and ChatGPT

- With the skill, Claude followed its steps: October against November, the top products and customers, a risk, and recommendations.
- ChatGPT showed November only, with no October comparison and no products or customers. The numbers it gave are correct.
- ChatGPT again drew its own cards next to my chart.

## Known limitations

- I did not test whether Claude asks for approval again after a skill changes.
- An app that loads no skills gives a thinner review, because the steps live in the skill.

## Screenshots

- `claude.png`: the monthly review in Claude with the skill in use, the 500,000 target and the Sales Manager
- `chatgpt.png`: the same question in ChatGPT, with the 600,000 target and the Finance Head

## Practice

Practice:

## Reflection

1. **What I learned:** I learned that a tool gives the model an action, and a skill tells it how to do a whole job. The sales review skill is the same for every company, but the playbook is different for each one. The same question gave a 500,000 target and the Sales Manager in Claude, and a 600,000 target and the Finance Head in ChatGPT, because I was signed in as a different company in each.

2. **What was difficult:** Claude gave a good review at first, but it had not used the skill at all. I could not tell from the answer, so the server logs had to be turned on. They showed only tool calls. That account was on the free plan. When I connected from a paid account, Claude read the skill. That sign-up also made a new empty company, so it needed sample data before the final test.

3. **What I want to learn next:** I want to see what happens when a skill changes after a user has already approved it. I also want to learn how to give a full review in apps that do not load skills, like ChatGPT. The next step is Durable Objects, where each user's draft order is kept.
