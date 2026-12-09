Live MCP URL: https://learn-mcp-step-03.smile-mcp.workers.dev/mcp

# Step 03 Notes

## What I built
The step 2 notes server, now also offering notes as resources and one prompt. It has:
- 4 tools: `create_note`, `list_notes`, `get_note`, `delete_note` (unchanged from step 2).
- A resource template `note://{id}`: `resources/list` lists every saved note and `resources/read` returns the note's text.
- One prompt, `summarize_notes`, with an optional `tag` argument.
Notes are still stored in Workers KV (binding `NOTES`, the same namespace as step 2).

## Tool, resource or prompt?
| Feature | Primitive | Why |
| --- | --- | --- |
| create / delete a note | tool | It changes data, so the model decides when to call it and hosts can ask for confirmation. |
| list / get a note | tool | The model needs to look notes up while it answers. |
| a note's text at `note://{id}` | resource | Fixed address, read-only, and the user or app can attach it to the chat on purpose. |
| "summarize my notes" | prompt | A ready-made request a person picks. |
The same data is reachable all three ways. If I had to move one thing: `get_note` and the resource do almost the same job, but I kept both because some clients show only tools and some show resources.

## Why MCP prompts are rarely used today, and how a skill is different
A prompt is picked by the person, usually from a slash menu, and each client shows (or hides) prompts in its own way, so many users never see them. (added) A skill served over MCP (step 10) is different: the model itself decides to load it when the task needs it, it can hold longer instructions and files, and it travels with the server, so the same know-how works the same way in every client that supports skills.

## Why the list-changed notification only sometimes arrives
When a note is created or deleted the server calls `handler.notify.resourcesChanged()`. It only reaches clients that have an open `subscriptions/listen` stream on the same handler in the same Worker instance, and it does nothing otherwise. (added) That is fine here because every client can still call `resources/list` again at any time.

## The `tag` argument
Notes have no separate tag field yet, so `tag` is a focus word: the prompt tells the model to include only notes that mention it.

## Tests
`npm test` runs 6 Vitest tests in the Workers runtime: the 3 notes tool tests from step 2, plus a created note appearing in `resources/list` and being readable with `resources/read`, an error for an unknown `note://` id, and `prompts/list` and `prompts/get` for `summarize_notes`.

## How to run it
- Local: `npm run dev`
- Test: `npm test`
- Deploy: `npm run deploy`
## What each client showed
- Claude: the prompt appears as "Summarize my notes" in the + menu under Plugins. Running it added the prompt text to the chat as an attachment (`summarize_notes_text`), and Claude then called `list_notes` and summarized the notes about Karachi (`claude.png`). (added) I did not find a place in the Claude chat to attach a note as a resource, so I show the resource in the MCP Inspector.
- MCP Inspector: the Prompts tab shows `summarize_notes` and its message (`inspector.png`), and the Resources tab lists the `note://` resources and reads one (`inspector-resource.png`).
- ChatGPT: in my test ChatGPT showed only the tools. `@learn-mcp-step-03 What notes do I have?` called `list_notes` and returned the 4 notes (`chatgpt.png`). I did not find a place to attach resources or run prompts in ChatGPT.
