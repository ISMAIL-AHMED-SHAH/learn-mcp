# Step 01 Notes

## What I built
I built an MCP server named `learn-mcp-step-01` and connected it to Claude as a custom MCP server. It has two tools:

- `greet`: greets a person by their name.
- `get_time`: returns the current date and time for a given timezone, such as Asia/Karachi or America/New_York. If no timezone is given it uses Asia/Karachi.

Both tools work in Claude and in the MCP Inspector.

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