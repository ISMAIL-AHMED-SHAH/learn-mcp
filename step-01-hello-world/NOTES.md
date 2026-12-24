Live MCP URL: https://learn-mcp-step-01.smile-mcp.workers.dev/mcp

Route: On my own

Hours: about 4 in total (an estimate from the step's length, I did not track the time)

# Step 01 Notes

## What I built
I built an MCP server named `learn-mcp-step-01` and connected it to Claude as a custom MCP server. It has two tools:

- `greet`: greets a person by their name.
- `get_time`: returns the current date and time for a given timezone, such as Asia/Karachi or America/New_York. If no timezone is given it uses Asia/Karachi.

Both tools work in Claude and in the MCP Inspector. In ChatGPT I called `greet` as a custom MCP server.

Screenshots: `claude.png` and `chatgpt.png`.

## Why `createServer()` creates a new `McpServer` for every request
Stateless means the server does not keep its own memory between requests. Every request is handled independently. Creating a new `McpServer` for each request keeps things clean and avoids carrying old session data into a new request. (added) Because of this, any copy of the Worker can answer any request, and anything that must be remembered later goes into a store like KV, D1 or Neon.

## Why `get_time` has a `try/catch`
The `try/catch` handles errors safely. If someone enters an invalid timezone, the tool catches the error and returns a proper error message instead of crashing the server.

## How to run it
- Local: `npm run dev` (server at http://localhost:8787/mcp)
- Test: MCP Inspector (`npx @modelcontextprotocol/inspector`), transport Streamable HTTP
- Deploy: `npm run deploy`
- Live endpoint: https://learn-mcp-step-01.smile-mcp.workers.dev/mcp

## Problems I faced
- I faced an npm version conflict during setup. (added) `agents@0.34.1` needed `@modelcontextprotocol/server@2.4.0`, but the docs example used `2.3.1`, so I installed the matching versions instead of forcing it.
- (added) The first deploy failed until I verified my Cloudflare email address.
## Test
`npm test` runs a Vitest test inside the Workers runtime. It sends 20 concurrent `greet` calls with different names and checks that each response contains only its own name. It passes, so the server keeps no state between requests. (added) If one McpServer were created once at module level and shared, concurrent requests could mix up or fail on that shared server.

## Known npm audit warnings
`npm audit` reports 5 issues (cross-spawn, ws and the packages that depend on them). (added) As far as I checked, they are in dev tools or in code the Worker does not run, and the only fix npm offers would downgrade wrangler to version 3, so I left them as they are for now.

## Reflection

1. **What I learned:** I learned that a stateless server does not remember anything between requests, so it creates a new `McpServer` each time. If something has to be remembered, it needs a store like KV or a database.

2. **What was difficult:** I had an npm version conflict because `agents` needed a different version of the MCP server package. I installed the matching version instead of forcing it. My first deploy also failed until I verified my Cloudflare email.

3. **What I want to learn next:** I want to learn how to save data properly and design tools that the model uses correctly.
