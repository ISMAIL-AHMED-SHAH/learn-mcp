# Changelog

What changes for the people and apps that use the server. The newest is first.

## 1.1.4 (2 January 2027)

After the demo for the client:

- "I could not tell if the tool ran." The apps are now told to say after every change what was saved, or that nothing was.

## 1.1.3 (2 January 2027)

- Nothing changes for a user. Stricter tests: the code was broken on purpose in 20 places, and four breaks had not been noticed.

## 1.1.2 (1 January 2027)

- Half a name, such as "UHT milk", still changes nothing, but the answer now names the closest products. In the first round the chat gave up on the draft order there and opened the form.

## 1.1.1 (1 January 2027)

After the first prompts in Claude:

- A company without any product says so, and that the connection may be for the wrong company. An invited person also has an empty company of their own, and choosing it looked like "no stock".
- Something unknown in a sale or a count is asked about, not added as a new product.
- The question what urgent buying cost leads to the dashboard.

## 1.1.0 (1 January 2027)

After the first talk with a client, a restaurant:

- Something bought in the market because it ran out can be recorded, with the money paid. The answer says how much more it cost than from the usual supplier.
- A new block on the dashboard, urgent buying: what was paid, how much more than usual, and for which products.

## 1.0.0 (31 December 2026, deployed by hand)

The first version of Stockroom Inventory:

- The stock table, with everything that is running low, and every change with its reason and person.
- Purchase orders: a draft in the chat or a form on screen, a manager's approval above the company's limit, the text for the supplier, and the delivery.
- One dashboard, made from the blocks that fit the question.
- A weekly reorder review that follows each company's own playbook.
