# How events work

An app no longer has to ask "is there anything new?". It subscribes, and the server tells it. The server has two events:

| Event | When | What it holds |
| --- | --- | --- |
| `order.created` | A new order was saved with `create_order`, the order form (`save_order_form`) or `submit_draft` | Order ID, date, total, currency, customer name |
| `sales.threshold_reached` | A month's revenue reached the company's `monthly_revenue_target` | Month, total, threshold, currency |

An event is a short note, not the record. It never holds an email, a phone number or an address. The description of each event
tells the model which tool to call next.

## From an order to the app

1. The tool saves the order **and** its event in one transaction. This is the outbox: the table `public.events`.
2. After the commit the tool puts one `publish` message on the queue, and answers. It never waits for a subscriber.
3. The consumer finds the company's members, asks each one's `UserState` object who subscribed, and queues one `deliver` message
   for each subscription.
4. For each `deliver` message it checks **again** that the person is still a member, then sends one signed POST.

Messages on the queue hold only IDs. The text of the event is read from Neon at the last moment, under row-level security.

| It breaks | What happens |
| --- | --- |
| The order is rolled back | Its event is rolled back with it |
| The queue does not accept the message | The order is saved. The next event, or the hourly check, sends it |
| Publishing stops half way | It is done again. What was already sent is recognised |
| The receiver does not answer | Tried again after 10, 30, 90 and 270 seconds, then given up. Other subscribers do not wait |
| The receiver says 410 | Given up at once |
| Neon or D1 does not answer | The same retries. Then the dead-letter queue ends that delivery |

## Three ways to hear about it

| Way | For | How |
| --- | --- | --- |
| Webhook (`events/subscribe`) | Apps with a public address, such as ChatGPT | The server sends each event to the app |
| Poll (`events/poll`) | Apps without one, such as Claude Code in a terminal | The app asks "what came after this place?" |
| `list_recent_events` | Apps without the extension | An ordinary tool, from the same table |

The spec has a fourth way, push, an open connection for each subscription. It is optional and not built.
The SDK has no server side for Events yet, so `src/events-extension.ts` handles the methods itself.

## Copies

A queue may bring a message twice, and a receiver may get an event and then lose its answer. So a copy is possible, and harmless:

- `eventId` is the same in every delivery, in every poll and in `list_recent_events`. An app that has seen it can ignore it.
- `webhook-id` is the same in every try of one delivery.
- The subscriber's object knows which events are still open, so a repeated message normally sends nothing.

## The target

The threshold is `monthly_revenue_target` in the company playbook, set by an admin with `update_company_playbook`. A month is
announced once. A higher target can be announced again, a lower one cannot. If the target is set below what was already sold, the
next order of that month announces it.

A bulk import brings in past orders, so it announces none of them. It can still take the **current** month over the target.

## Where things live, and why

| Data | Where | Why |
| --- | --- | --- |
| Events, and "this target was announced" | Neon | They must be saved, or not saved, together with the order |
| Subscriptions, open deliveries, secrets | `UserState`, one object per person and company | They belong to the person and end with their access |

The other choice was one object per company, named from the company ID. It has one place to send from. But it would hold everybody's
subscriptions and secrets, and every event of the company would go through that one object. With one object per person, publishing has
to ask every member's object, also those without a subscription. That is fine for companies of tens of people. For thousands I would
choose the company object.

This differs from the step's text in one point: the last threshold sent is in Neon, not in `UserState`. In `UserState` it could say
"announced" for an order that was then rolled back.

## Safety of the address

Before the first event, and for the DNS check before every single one:

- Only `https`, port 443, a real name, no IP address, no user name in the URL.
- The name is looked up, and **every** address behind it must be public.
- Redirects are not followed.
- The address must first answer a signed question with the right word, so nobody can point events at a stranger.
- Each new address counts as one of the person's 20 writes per minute.

Every request is signed (Standard Webhooks, HMAC-SHA256) with the secret that the app chose. The address and the secret are never logged.

## From an event to the next step

> **Event:** `sales.threshold_reached`, month 2026-12, threshold 600,000
> **Claude:** December reached its target. Shall I make the report?
> **User:** Yes.
> **Claude** calls `generate_sales_report` from 2026-12-01 to 2026-12-31. It runs as a task (step 14).
> For a quick look it calls `get_sales_summary` instead, which opens the chart (step 9).

> **Event:** `order.created`, order 512, date 2026-12-25
> **Claude** calls `list_orders` from 2026-12-25 to 2026-12-25, which opens the orders table.

`test/events.spec.ts` runs both flows, with the date and month taken from the event itself.

## Limits

- At most 10 subscriptions per person and company. Each lives at most 24 hours, and the app renews it.
- A subscription that starts from an older place gets at most 100 missed events. If there are more, it starts from now and is told that it missed some.
- The DNS check and the request are two moments. A name that changes in between could still lead elsewhere. A Worker cannot pin the address.
- A webhook subscription lives on after the app is disconnected, until its time is over. Removing the person ends it at the next event.
- Old events are never deleted.
- The hourly check wakes Neon once an hour, and an app that polls keeps it awake.
