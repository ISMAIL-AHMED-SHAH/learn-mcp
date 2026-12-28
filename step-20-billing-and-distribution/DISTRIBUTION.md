# DISTRIBUTION.md: getting listed in the two directories

The step asks us to **prepare** the papers, not to submit. Nothing was submitted. Rules checked on 2026-12-28:

- Claude: [Submit a connector](https://claude.com/docs/connectors/building/submission) and the [review criteria](https://claude.com/docs/connectors/building/review-criteria)
- ChatGPT: [Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines)

## 1. Still missing before we could submit

1. **A business that may take the money.** Everything here is in Stripe's test mode, and Pakistan is not on [Stripe's list of countries](https://stripe.com/global). A real listing needs another payment company, or a business in a supported country.
2. **An address of our own.** `workers.dev` belongs to Cloudflare. A product needs its own domain, a website, and a support email on it.
3. **Published pages** for the documentation, the privacy policy and the terms. The drafts are below. A lawyer should read them first.
4. **Proof of the email address at sign-up.** Today anybody can sign up with any address (`SECURITY.md`, section 8).
5. **A paid Claude plan** for the account that submits, and a **verified** person or company in OpenAI's dashboard.
6. **A second server for ChatGPT** with `UPGRADE_LINKS` set to `off` (section 3).
7. **An icon.**

## 2. Claude's checklist

| Asked for | State |
| --- | --- |
| Remote server, `https` | Done |
| OAuth 2.0 | Done (step 04 and later) |
| A `title` and `readOnlyHint` or `destructiveHint` on every tool | Done. `src/gate.ts` sets the title, and `test/billing/listing.spec.ts` checks every tool |
| Every tool tried in Claude | Partly: the prompts of step 19, and the new tools in this step's live test |
| Documentation, privacy policy, support contact | Drafts below, not published |
| Test account full of data, for reviewers | Plan in section 6 |
| 3 to 5 PNG pictures, at least 1,000 pixels wide, only the answer and not the prompt | Plan in section 7 |
| Allowed link addresses, only our own | One: the server's own address. `my-plan` opens `/billing` there. Never list `checkout.stripe.com`, because it is not ours |
| Seven promises about the rules, one of them about **financial transactions** | **Ask first.** `upgrade_plan` moves no money itself: it opens Stripe's page, where the person pays for this product. If the reviewers do not want that, `UPGRADE_LINKS=off` removes it |

**The listing text:**

- **Name:** Stockroom Sales
- **One line (at most 200 characters):** Ask about your company's sales, see dashboards, save and import orders, and build yearly reports that an admin approves.
- **Description (at most 2,000 characters):** Stockroom Sales connects your company's order data to the chat. Ask "how did we do last quarter?" and get one screen with the right figures and charts. Look up orders, record a new order in a form, or import a CSV. Build a sales report in the background, and publish it after an admin approves it. Every person sees only their own company's data. Actions that cannot be undone ask you first. A free plan is included.
- **Before you connect:** an account and a company. Both are made on the sign-in page.
- **Reads or writes:** both.

## 3. ChatGPT's checklist

| Asked for | State |
| --- | --- |
| No subscription plans shown, no upgrades, no link to a payment page | `UPGRADE_LINKS=off`, see below |
| `readOnlyHint`, `destructiveHint` and `openWorldHint` written out on every tool | Done, checked by the same test |
| A published privacy policy: what data, why, who gets it, how long, what users can control | Draft below |
| A demo account that works without a new sign-up or a second factor | Plan in section 6 |
| Only the data that is needed | Tools take no chat history and no location. A customer's name and email address are part of an order |
| A verified person or company, and a support contact | Missing |

**What the switch does.** In `cloudflare.config.ts`, `UPGRADE_LINKS: bindings.text("off")`. Then:

- `upgrade_plan` does not exist, and `/billing` answers 404
- `get_my_plan` shows the used units and the limit, but no price, no other plan and no link
- the message at the limit says when counting starts again, and nothing about buying
- **the limits stay the same**, and a plan bought on our own website still counts

`test/billing/` checks all of this. The word "Free plan" still stands in the answer of `get_my_plan`. OpenAI's text does not say whether the name of the user's own plan is allowed, so that is a question for the review.

The same Worker cannot be both, so ChatGPT's listing needs a second deployment with the same database.

## 4. Privacy policy (draft)

> **Draft, not legal advice.** Names in brackets must be filled in.

**Who we are.** [Company], [address], [support email].

**What we store and why**

| Data | Why | How long |
| --- | --- | --- |
| Your name, email address and password (only as a hash) | To sign you in | Until your account is deleted |
| Your company, its members and their roles | To decide who may see and do what | Until the company is closed |
| Orders, customers' names and email addresses, products, reports, policy texts | You give them to us so that you can ask about them | Until your company deletes them or is closed |
| Who used which tool, when, and how it ended. Not what was typed | Security, and so that your admins can check | Until the company is closed |
| The network address of a sign-in try | To stop password guessing | Short-lived counters |
| The number of units used in a month | Your plan's limit | Until the month after |
| Your Stripe customer ID and plan | To know what was paid | Until the company is closed |

**What we do not do.** We do not read or keep your conversation. We see only what the AI app sends to a tool. We do not sell data, show advertising, or train AI models with your data. We never see your card number: you type it on Stripe's page.

**Who else handles the data.** Cloudflare (runs the server, the sign-in database and the AI model for search), Neon (the business database, in Singapore), Stripe (payment). Your AI app (Claude or ChatGPT) sees the answers it asks for, under its own privacy policy.

**What you can do.** Remove the connection in your AI app at any time. Ask an admin to remove you from the company. Write to [support email] to see, correct or delete your data. We answer within 30 days.

**Changes.** We announce them on this page [number] days before.

## 5. Terms of service (draft)

> **Draft, not legal advice.**

1. **The service.** Stockroom Sales lets an AI app read and write your company's sales data when you ask it to.
2. **Your account.** Give your real email address and keep your password secret. Admins are responsible for who is in their company.
3. **Your data is yours.** You may only put in data that you are allowed to use, also your customers' names and addresses.
4. **AI makes mistakes.** The numbers come from your database, but the AI app chooses the question and writes the text around them. Check before you decide something important.
5. **Plans.** Prices and monthly limits are on the plan page. A subscription renews each month until you cancel. After you cancel, it runs to the end of the paid month. Unused units do not carry over.
6. **At the limit** the tools stop until the next month or a bigger plan. Your data stays.
7. **Not allowed:** attacking the service, going around the limits, or using it for anything illegal.
8. **Ending.** You can stop at any time. We can close an account that breaks these terms, after a warning when that is possible.
9. **Liability and law.** [To be written by a lawyer, for the country of the company.]

## 6. The reviewers' test account

- **Two people in one company, "Directory Review":** `review-admin@[our domain]` (admin) and `review-member@[our domain]` (member), so that the refusals can be seen too.
- **Full of data:** the 250 sample orders (`scripts/seed.mjs`), the policy texts (`scripts/embed.mjs`), one published report, one report that waits for approval, and one import with a bad row.
- **On the Team plan**, so that a reviewer never meets the limit. A second company on Free shows what the limit looks like.
- **No second factor and no email code.** Both directories ask for that.
- **The passwords go only into the submission form**, never into this public repository. They change after each review.
- **What to try:** "How did we do last quarter?", "Show the last 5 orders", "Create an order for Ayesha Khan: 2 staplers" (it asks first), "Build the 2026 sales report" (it needs an approval), "What is my plan?"

## 7. The pictures

PNG, at least 1,000 pixels wide, only the app's answer. The prompt is sent as text beside it. All with the sample company.

| # | Prompt | Shows |
| --- | --- | --- |
| 1 | How did we do last quarter? | The dashboard with figures, months and products |
| 2 | Show me my pending import and my draft order | Two other blocks on the same screen |
| 3 | I want to record a new order | The order form |
| 4 | Build the 2026 sales report | The finished report |
| 5 | What is my plan? | `get_my_plan`. For Claude only: ChatGPT's listing shows no plans |

`claude.png` and `chatgpt.png` in this folder are for the bootcamp and show the prompts, so they cannot be used here.
