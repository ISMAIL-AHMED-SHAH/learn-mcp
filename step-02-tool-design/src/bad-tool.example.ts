import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// DELIBERATELY BAD design, kept only as an example for TOOL-DESIGN-COMPARISON.md.
// It is never registered on the real server (see src/index.ts).
export function registerBadNoteTool(server: McpServer) {
  server.registerTool(
    "do_it", // vague name: do what?
    { inputSchema: z.object({ data: z.any() }) }, // no description, no limits, any shape
    async ({ data }) => ({
      content: [{ type: "text" as const, text: JSON.stringify(data) }],
    }),
  );
}