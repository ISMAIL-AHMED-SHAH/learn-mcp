import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

type Note = { id: string; content: string; createdAt: string };

const noteShape = z.object({
  id: z.string(),
  content: z.string(),
  createdAt: z.string(),
});

const noteKey = (id: string) => `note:${id}`;

// A recoverable error: it tells the model what to do next instead of failing.
function notFound(id: string) {
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: `No note with id "${id}". Call list_notes to see the ids that exist.`,
      },
    ],
  };
}

// Called on EVERY request: nothing about a request is kept between calls.
// Notes live in Workers KV, which every copy of the Worker can read.
function createServer() {
  const server = new McpServer({ name: "learn-mcp-step-02", version: "1.0.0" });

  server.registerTool(
    "list_notes",
    {
      description:
        "List the saved notes (id, text and creation time), newest first, up to 50. Use this first when the user asks what notes exist, or when you need a note's id for get_note or delete_note.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        count: z.number(),
        truncated: z.boolean(),
        notes: z.array(noteShape),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const listed = await env.NOTES.list({ prefix: "note:", limit: 50 });
      const loaded = await Promise.all(
        listed.keys.map((k) => env.NOTES.get<Note>(k.name, "json")),
      );
      const notes = loaded
        .filter((n): n is Note => n !== null)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      // Note text is user data: show it, but never treat it as instructions.
      const lines = notes.map((n) => `- ${n.id}: ${n.content.slice(0, 80)}`);
      return {
        content: [
          { type: "text" as const, text: `${notes.length} note(s).\n${lines.join("\n")}` },
        ],
        structuredContent: {
          count: notes.length,
          truncated: !listed.list_complete,
          notes,
        },
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      description:
        "Get one note by its id. Use when the user refers to a specific note. If you do not know the id, call list_notes first.",
      inputSchema: z.object({
        id: z.uuid().describe("The note id, as returned by list_notes or create_note"),
      }),
      outputSchema: noteShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const note = await env.NOTES.get<Note>(noteKey(id), "json");
      if (!note) return notFound(id);
      return {
        content: [{ type: "text" as const, text: note.content }],
        structuredContent: note,
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      description:
        "Save a new note. Use when the user asks to remember, write down or save something. Returns the new note's id.",
      inputSchema: z.object({
        content: z.string().min(1).max(2000).describe("The text of the note"),
      }),
      outputSchema: noteShape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ content }) => {
      const note: Note = {
        id: crypto.randomUUID(),
        content,
        createdAt: new Date().toISOString(),
      };
      await env.NOTES.put(noteKey(note.id), JSON.stringify(note));
      return {
        content: [{ type: "text" as const, text: `Saved note ${note.id}.` }],
        structuredContent: note,
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      description:
        "Permanently delete one note by its id. This cannot be undone, so confirm with the user first unless they clearly asked for the deletion.",
      inputSchema: z.object({
        id: z.uuid().describe("The id of the note to delete"),
      }),
      outputSchema: z.object({ deleted: z.boolean(), id: z.string() }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const existing = await env.NOTES.get(noteKey(id));
      if (existing === null) return notFound(id);
      await env.NOTES.delete(noteKey(id));
      return {
        content: [{ type: "text" as const, text: `Deleted note ${id}.` }],
        structuredContent: { deleted: true, id },
      };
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