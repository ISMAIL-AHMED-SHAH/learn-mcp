# CLIENT.md: the client's words

**Sections 1 and 2 and the sentences in section 5 are the client's own, from a talk with Ismail Ahmed on 31 December 2026.** Claude wrote sections 3 and 4 and the checks in section 5 from them. The answers in section 6 are the client's too, sent after the demo. Claude translated them.
The client agreed that this is public course work.

**Status: our first client.** On 2 January 2027 Ismail Ahmed declared Keamari Fast Foods the first official client of Stockroom Inventory. The plan is to connect it to the restaurant's POS system later (section 7).
Nothing is signed or paid yet. The demo was on 2 January 2027 (section 6). Two of the five acceptance tests need the two trial weeks (section 5).

## 1. The client

| | |
| --- | --- |
| Name, or how they want to be called | Akram Jadoon / Keamari Fast Foods |
| Real shop, or a classmate who plays one | Real shop/restaurant |
| What they sell, how many products, how many people | They sell pizza and fast food. 12 people work there, with the cashier and the riders. Under 100 products, bought daily and in bulk |
| Date of the talk | 12-31-2026 |

Ask first: "May I write down what you say and put it in my public course work?" Leave out phone numbers, prices and names they do not want to show.

## 2. The talk (30 minutes)

Ask, then listen. Do not show the app yet.

1. How do you know today what is in stock? (Paper, Excel, memory?)
2. Tell me about the last time something ran out. What did it cost you?
3. Tell me about the last time you ordered too much, or the same thing twice.
4. How do you decide that it is time to reorder? Who decides how many?
5. Who may order? Is there an amount above which you want to be asked first?
6. How do you send an order to a supplier: phone, WhatsApp, email?
7. What do you do when a delivery is late, or only a part of it comes? *(Our app books whole orders only.)*
8. Do you count the shelves? How often, and what happens when the number is wrong?
9. Who in your shop would use this, on which phone or computer? Do they use Claude or ChatGPT?
10. In which language do your people write? *(Try one question in Urdu or Roman Urdu in the demo.)*
11. If this saved you time every week, what would it be worth to you a month?
12. What would make you say no?

| # | Question | What they said, in their words |
| --- | --- | --- |
| 1 | How do you know today what is in stock? (Paper, Excel, memory?) | From memory. |
| 2 | Tell me about the last time something ran out. What did it cost you? | An item ran out today, and we had to buy it urgently at a higher price. This affects our customers. |
| 3 | Tell me about the last time you ordered too much, or the same thing twice. | It happens often. Then we order less in the next order. |
| 4 | How do you decide that it is time to reorder? Who decides how many? | We order daily. As the owner, I decide myself. |
| 5 | Who may order? Is there an amount above which you want to be asked first? | The purchaser also places orders. If an order is above 80k, it needs my approval. |
| 6 | How do you send an order to a supplier: phone, WhatsApp, email? | WhatsApp. |
| 7 | What do you do when a delivery is late, or only a part of it comes? *(Our app books whole orders only.)* | We buy on an urgent basis at the commercial price to keep the work going. This is separate from the normal order. |
| 8 | Do you count the shelves? How often, and what happens when the number is wrong? | If the count is wrong, we count again and match it with the sales. |
| 9 | Who in your shop would use this, on which phone or computer? Do they use Claude or ChatGPT? | The cashier will use it on a laptop, and I will also use it on my phone. |
| 10 | In which language do your people write? *(Try one question in Urdu or Roman Urdu in the demo.)* | Roman Urdu. |
| 11 | If this saved you time every week, what would it be worth to you a month? | 2,000 rupees. |
| 12 | What would make you say no? | The app is not tested yet, so it is on a trial basis. We cannot fully trust it right now. If it works well, it is welcome. |

## 3. What changes because of the talk

| They need | The plan had | Decision |
| --- | --- | --- |
| When something runs out, they buy it in the market at a higher price (2, 7) | Only deliveries from suppliers | **Built in 1.1.0.** `record_stock_movement` takes an urgent purchase with the money paid, and the dashboard shows how much more it cost than the usual supplier |
| The stock is in the owner's memory (1) | Stock table, count correction | Kept. The first job of the trial is one count of the shelves |
| The owner decides on orders every day (4) | A weekly review | Kept. "Kya cheez khatam hone wali hai?" works on any day. No new part |
| The purchaser orders, the owner approves above 80,000 rupees (5) | An approval limit for each company | Kept. The limit is set to 80,000 for this company, and the purchaser is a member, not a manager |
| Orders go out on WhatsApp (6) | The app writes the text, a person sends it | Kept. They copy the text into WhatsApp. The app still sends nothing by itself |
| Sometimes only a part of a delivery comes (7) | Whole deliveries only | Not built. Receive the order and correct the count. If it happens every week in the trial, it is the next thing to build |
| They count again when a number is wrong (8) | Count correction, and every change with a name and a time | Kept |
| A cashier on a laptop, the owner and his brothers on phones (9) | Screens that fit a narrow chat | Kept. Tried on their own devices in the trial |
| Roman Urdu (10) | English prompts | Three of the 25 test prompts are now in Roman Urdu |
| No trust yet (12) | Two free weeks | Kept. During the trial they go on ordering as they do today, and compare |

## 4. The proposal

**For:** Keamari Fast Foods

**Problem:** The stock is in the owner's memory. When something runs out, it is bought in a hurry at a higher price, and customers notice it. Too much is ordered often too.

**What you get:** your stock, suppliers and orders in Claude or ChatGPT, in Roman Urdu. Ask "Kya cheez khatam hone wali hai?", prepare the order, and copy the text into WhatsApp. An order above 80,000 rupees waits for the owner. Every change has a name and a time, and you see what urgent buying costs you.

**What it does not do:** it sends nothing to suppliers by itself, it books whole deliveries only, it is not connected to your till, and it does no accounting.

**Price:** first two weeks free, then **2,000 rupees a month**, the sum the client named. It covers everybody who works there. Setup with your product list is included. You need no paid AI plan to start: [Claude's free plan allows one custom connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), and this app is one. The free plan has a limit on messages, so we look at that in the trial.

**First step:** one count of the shelves and two weeks with your real products. Then you decide.

### What the price means for us

2,000 rupees are about $7 (276 rupees for a dollar, [end of December 2026](https://www.brecorder.com/news/40455561)). The paid plans cost about $24 a month for all customers together (`plan.md`, section 8), so **four customers at this price** cover them. The trial and one small shop can stay on the free plans, at $0. For later customers the first idea stays $49 a month, but nobody has agreed to it yet.

## 5. Five acceptance tests, in the client's words

"I will pay for this if ..."

| # | In the client's words | How we check it | Result | Date |
| --- | --- | --- | --- | --- |
| 1 | "Jab ye waqai mera time bachaye." (When it really saves my time) | Time the daily question "what must we buy?" for three days as today, then for three days with the app. The app must be faster | **Not passed.** First try: "Time ka ziada farq nahi hai", but the danger of forgetting something is much smaller. Measured again over three days in the trial | 2027-01-02 |
| 2 | "Jab mujhe lage ke is se mera kaam behtar hoga." (When I feel that my work gets better) | Count how often something ran out. Fewer times in week 2 than in week 1, and the owner says yes | **Open**, needs the trial. First opinion: "Umeed to hai ke kaam behtar hoga", if restocking happens in time | 2027-01-02 |
| 3 | "Jab mujhe is ke use karne se revenue mein improvement nazar aaye." (When I see better revenue) | Two weeks are too short to prove revenue. We check what we can: the extra cost of urgent buying is lower in week 2 than in week 1 (dashboard, urgent buying). The sum itself is checked by case 16 in `verification/oracle.md` | **Open**, needs the trial. First opinion: "Bilkul hoga", because such situations and their cost are avoided | 2027-01-02 |
| 4 | "Jab ye mera extra kharcha na karwaye." (When it causes me no extra costs) | One fixed price. The owner and the cashier work through the trial without paying for Claude or ChatGPT | **Passed so far:** nobody had to pay anything. To watch: whether the free plans are enough for daily work | 2027-01-02 |
| 5 | "Jab ye mere restaurant ke computer, laptop aur mere aur mere bhaiyon ke phone par proper kaam kare." (When it works properly on our computer, laptop and phones) | On each device: ask what is running low, record a sale, open an order. All three must work | **Passed** on 1 laptop, 1 computer and 2 phones: all three worked on each. The phones had to be connected on the laptop first. The brothers' own phones are still to do | 2027-01-02 |

## 6. The demo

| What they liked | What confused them | What they asked for |
| --- | --- | --- |
| Much of the work is done for them. No stock runs out unnoticed below its reorder point, no time is lost with expensive urgent buying, and customers are not let down | They could not tell whether a tool had run, and which one. Connecting on a phone did not work at first | That ChatGPT's free plan is enough. That quantities are kept exactly: they have under 100 products, but buy them daily and in bulk |

**Date:** 2 January 2027. **Who tried it:** the owner, the cashier, a cook, and a waiter who also does the buying, each on a device of their own.

**Would they pay, and how much?** "Agar hamara kaam smooth hua to hum zaroor denge." (If our work runs smoothly, we will certainly pay.) The question was about 2,000 rupees a month, after the trial.

### What changes because of the demo

| They said | Decision |
| --- | --- |
| We cannot tell if the tool ran | **Changed the same day, in 1.1.4:** after every change the chat is told to say what was saved, or that nothing was. Claude and ChatGPT both do it (`after-the-demo.png`). "What changed today?" shows every change with a name |
| Connecting on the phone failed | The setup guide now says: connect on the laptop, then use the same account on the phone |
| The free plan should be enough | We count in the trial how often somebody reaches the limit. If use grows, they want to share out the work well |
| Quantities must be right | One count of the shelves at the start, then a short count each week. Every correction is in the list of changes |
| It is not faster | No promise about time any more. The proposal sells that nothing is forgotten |

## 7. Next: the POS system

Not built and not promised yet. Ismail Ahmed plans it for after the trial, because every sale now has to be told to the chat by hand.

- **What it would do:** the till reports what was sold, and the server takes it off the stock by itself.
- **What we must ask first:** which POS it is, whether it has an API or only an export (CSV), and who may open it for us.
- **What is missing in the data:** a recipe for each dish. A till sells one pizza, the stock loses flour, cheese and a box.
- **Smallest first version:** one file a day from the till, read by a script. An API only if that helps.
