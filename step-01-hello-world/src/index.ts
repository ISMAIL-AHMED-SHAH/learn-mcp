import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

// Called on EVERY request: the server is stateless, so nothing about a
// request may be kept between calls (no module-level server or counters).
function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "1.0.0",
  });

  server.registerTool(
    "greet",
    {
      description:
        "Greet a person by name. Use when the user asks to be greeted or says hello.",
      inputSchema: z.object({
        name: z.string().min(1).max(100).describe("The name of the person to greet"),
      }),
    },
    async ({ name }) => ({
      content: [
        { type: "text", text: `Hello, ${name}! Welcome to learn-mcp-step-01.` },
      ],
    }),
  );

  server.registerTool(
    "get_time",
    {
      description:
        "Get the current date and time in an IANA timezone, for example Asia/Karachi or America/New_York. Defaults to Asia/Karachi.",
      inputSchema: z.object({
        timezone: z
          .string()
          .max(64)
          .optional()
          .describe("IANA timezone name. Optional, defaults to Asia/Karachi"),
      }),
    },
    async ({ timezone }) => {
      const zone = timezone ?? "Asia/Karachi";
      // Intl throws a RangeError for an unknown timezone. We catch it and
      // return a readable error so the model can fix its input and retry.
      try {
        const time = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(new Date());
        return {
          content: [{ type: "text", text: `Current time in ${zone}: ${time}` }],
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown timezone "${zone}". Use an IANA name such as Asia/Karachi.`,
            },
          ],
        };
      }
    },
  );

  return server;
}

// Created once when the Worker starts. It calls createServer() per request.
const handler = createMcpHandler(createServer);

export default {
  fetch(request, env, ctx) {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler;