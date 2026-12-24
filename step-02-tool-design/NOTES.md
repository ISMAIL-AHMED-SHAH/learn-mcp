Live MCP URL: https://learn-mcp-step-02.smile-mcp.workers.dev/mcp

Route: On my own

Hours: about 4.5 in total (an estimate from the step's length, I did not track the time)

# Step 02 Notes

## What I built
I built an MCP server named `learn-mcp-step-02` with 4 tools:

- `create_note`: saves a new note.
- `list_notes`: shows the saved notes.
- `get_note`: retrieves a specific note using its ID.
- `delete_note`: deletes a note using its ID.

I connected this server to Claude and tested all these tools successfully. The notes are stored in Cloudflare KV (binding `NOTES`). (added) Each tool returns a short text summary plus structured content, and `delete_note` is marked destructive while the read tools are marked read-only.

## Why KV for notes instead of Worker memory
Worker memory is temporary and does not guarantee that data stays available between requests. If the Worker restarts or a new instance handles the request, the old data may not be there. KV stores notes persistently, so I can save a note and read it again in another request. (added) KV is eventually consistent, which is fine for notes.

## Two things I learned about good tool design
- Clear descriptions: every tool needs a description so Claude understands what it does and when to use it.
- Input schema: each tool defines its required inputs and types, which avoids wrong or missing values. Annotations also describe how a tool behaves.

## Tests
`npm test` runs 3 Vitest tests in the Workers runtime: 20 concurrent `create_note` calls that each keep their own text, a create, read and delete round trip, and a recoverable error for an unknown id.

## Problems I faced
- I tested the tools one by one: I created a note, listed my notes, retrieved one and deleted a test note, to understand the full flow.
- (added) The first `npm test` found no test files because the test file had not been created. I created it and all 3 tests passed.
- (added) After creating the KV namespace with `npx wrangler kv namespace create NOTES`, I added its id to `wrangler.jsonc` by hand.

## Bad vs good design
See `TOOL-DESIGN-COMPARISON.md` for a deliberately bad tool compared with the good one.

## How to run it
- Local: `npm run dev`
- Test: `npm test`
- Deploy: `npm run deploy`
## ChatGPT
Works in ChatGPT as a custom MCP server (called with @learn-mcp-step-02). Screenshot: chatgpt.png.

## Reflection

1. **What I learned:** I learned that a clear description and a proper input schema help the model pick the right tool and send the right values. I also learned why notes should be in KV and not in the Worker's memory.

2. **What was difficult:** My first `npm test` found no tests because the test file did not exist yet. I created it and all 3 tests passed. I also had to add the KV namespace id to `wrangler.jsonc` by hand.

3. **What I want to learn next:** I want to understand resources and prompts, and when to use them instead of a tool.
