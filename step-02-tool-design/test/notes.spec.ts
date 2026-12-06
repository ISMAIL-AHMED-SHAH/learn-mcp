import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

type ToolResult = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
};

let nextId = 1;

// Sends one MCP tools/call request straight to the Worker.
async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const res = await exports.default.fetch(
    new Request("https://example.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: nextId++,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  const message = JSON.parse(dataLine ? dataLine.slice(6) : text) as { result?: ToolResult };
  if (!message.result) throw new Error(`No result in response: ${text}`);
  return message.result;
}

describe("notes tools on a stateless server", () => {
  it("handles 20 concurrent create_note calls, each keeping its own text", async () => {
    // The "-end" suffix stops "User1" from matching "User10".
    const texts = Array.from({ length: 20 }, (_, i) => `note-for-User${i + 1}-end`);
    const results = await Promise.all(texts.map((content) => callTool("create_note", { content })));

    results.forEach((r, i) => {
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent?.content).toBe(texts[i]);
    });
    expect(new Set(results.map((r) => r.structuredContent?.id)).size).toBe(20);

    // Every note was written to the shared store, so list_notes sees all of them.
    const listed = await callTool("list_notes", {});
    const stored = (listed.structuredContent?.notes as { content: string }[]).map((n) => n.content);
    texts.forEach((t) => expect(stored).toContain(t));
  });

  it("creates, reads and deletes a note", async () => {
    const created = await callTool("create_note", { content: "round-trip note" });
    const id = created.structuredContent?.id as string;

    const got = await callTool("get_note", { id });
    expect(got.structuredContent?.content).toBe("round-trip note");

    const deleted = await callTool("delete_note", { id });
    expect(deleted.isError).toBeFalsy();

    const gone = await callTool("get_note", { id });
    expect(gone.isError).toBe(true);
  });

  it("returns a recoverable error for an unknown id", async () => {
    const r = await callTool("get_note", { id: "00000000-0000-4000-8000-000000000000" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("list_notes");
  });
});