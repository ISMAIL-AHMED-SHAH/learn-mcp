Live MCP URL: https://learn-mcp-step-03.smile-mcp.workers.dev/mcp

Route: On my own

Hours: about 3.5 in total (an estimate from the step's length, I did not track the time)

# Step 03 Notes

## What I built

In this step, I extended my Step 2 notes server by adding resources and a prompt. It now has:

- 4 tools: `create_note`, `list_notes`, `get_note`, and `delete_note` (same as Step 2).
- A resource template `note://{id}`: `resources/list` shows all saved notes, and `resources/read` lets me read a note's text.
- One prompt, `summarize_notes`, with an optional `tag` argument.

Notes are still stored in Workers KV using the same `NOTES` binding from Step 2. This means notes created in Step 2 are also available in Step 3. If I delete a note in one step, it is also deleted from the other.

## Known limit: no authentication yet

Anyone who has the `/mcp` URL can use the tools, including `create_note` and `delete_note`. For now, I am only keeping test notes in it. Sign-in and separate user data will be added in Step 4.

## Tool, resource or prompt?

| Feature | Primitive | Why |
| --- | --- | --- |
| Create / delete a note | Tool | These actions change data, so the model decides when to use them, and the host can ask for confirmation. |
| List / get a note | Tool | The model uses these tools to find notes whenever it needs them. |
| A note's text at `note://{id}` | Resource | It has a fixed address and is read-only. The user or app can choose to attach it to the chat. |
| "Summarize my notes" | Prompt | It is a ready-made request that the user can select and use. |

I understood that tools, resources, and prompts have different purposes. Tools are used to perform actions, resources provide information to read, and prompts give the model a ready-made instruction. I kept both `get_note` and the resource because they do almost the same job, but different clients may support tools or resources differently.

## Why MCP prompts are rarely used today, and how a skill is different

MCP prompts are usually selected by the user, for example from a slash menu. Different clients show prompts in different ways, and some may not show them at all. This is why many users may not use them.

Skills work differently. The model can decide to load a skill when it needs it for a task. A skill can also contain detailed instructions and files. When served over MCP (Step 10), it comes with the server, so the same knowledge can be used across different clients that support skills.

## Why the list-changed notification only sometimes arrives

When I create or delete a note, the server calls `handler.notify.resourcesChanged()`.

I learned that this notification only reaches clients that have an open `subscriptions/listen` stream on the same handler. Otherwise, the notification does not arrive.

This is not a major issue because the client can always call `resources/list` again to get the latest notes.

## The `tag` argument

My notes do not have a separate tag field yet. For now, I use `tag` as a focus word. The prompt tells the model to include only those notes that mention that word.

## What each client showed

- **Claude:** The prompt appears as "Summarize my notes" in the + menu under Plugins. When I ran it, Claude added the prompt text to the chat (`summarize_notes_text`) and then called `list_notes` to summarize the notes about Karachi (`claude.png`). I could not find an option in Claude chat to attach a note as a resource, so I used MCP Inspector to check the resource.
- **MCP Inspector:** The Prompts tab shows `summarize_notes` and its message (`inspector.png`). The Resources tab shows the `note://` resources and lets me read a note (`inspector-resource.png`).
- **ChatGPT:** In my test, ChatGPT showed only the tools. I used `@learn-mcp-step-03 What notes do I have?` and it called `list_notes` to show my 4 notes (`chatgpt.png`). I could not find an option to attach resources or run prompts in ChatGPT.

## Tests

I ran `npm test`, which executes 6 Vitest tests inside the Workers runtime.

These include the 3 notes tool tests from Step 2, along with:

- Checking that a newly created note appears in `resources/list`.
- Checking that the note can be read using `resources/read`.
- Checking the error for an unknown `note://` ID.
- Testing `prompts/list` and `prompts/get` for `summarize_notes`.

## How to run it

- Local: `npm run dev`
- Test: `npm test`
- Deploy: `npm run deploy`

## Reflection

1. **What I learned:** I learned the difference between the three: tools do actions, resources give information to read, and prompts are ready-made instructions that the user picks.

2. **What was difficult:** Clients do not show everything. I could not find a way to attach a note as a resource in Claude chat, and ChatGPT showed only the tools. I used MCP Inspector to check the resources and wrote down what each client showed.

3. **What I want to learn next:** I want to add sign-in, so that each user sees only their own notes.
