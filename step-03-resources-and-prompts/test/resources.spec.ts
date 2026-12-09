import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

type RpcMessage = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
};

let nextId = 1000;

// Sends one JSON-RPC request straight to the Worker and returns the reply.
async function rpc(method: string, params: Record<string, unknown>): Promise<RpcMessage> {
  const id = nextId++;
  const res = await exports.default.fetch(
    new Request("https://example.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }),
  );
  const text = await res.text();
  const dataLines = text.split("\n").filter((l) => l.startsWith("data: "));
  const messages = (
    dataLines.length ? dataLines.map((l) => JSON.parse(l.slice(6))) : [JSON.parse(text)]
  ) as RpcMessage[];
  return messages.find((m) => m.id === id) ?? messages[0];
}

describe("notes as resources", () => {
  it("lists a created note as a note:// resource and reads its text", async () => {
    const created = await rpc("tools/call", {
      name: "create_note",
      arguments: { content: "resource test note" },
    });
    const id = (created.result?.structuredContent as { id: string }).id;
    const uri = `note://${id}`;

    const listed = await rpc("resources/list", {});
    const uris = (listed.result?.resources as { uri: string }[]).map((r) => r.uri);
    expect(uris).toContain(uri);

    const read = await rpc("resources/read", { uri });
    const contents = read.result?.contents as { uri: string; text: string }[];
    expect(contents[0].uri).toBe(uri);
    expect(contents[0].text).toBe("resource test note");
  });

  it("returns an error for a note:// resource that does not exist", async () => {
    const read = await rpc("resources/read", {
      uri: "note://00000000-0000-4000-8000-000000000000",
    });
    expect(read.error).toBeDefined();
  });
});

describe("summarize_notes prompt", () => {
  it("is listed and returns messages that mention the tag and the notes tools", async () => {
    const listed = await rpc("prompts/list", {});
    const names = (listed.result?.prompts as { name: string }[]).map((p) => p.name);
    expect(names).toContain("summarize_notes");

    const got = await rpc("prompts/get", {
      name: "summarize_notes",
      arguments: { tag: "karachi" },
    });
    const messages = got.result?.messages as { role: string; content: { text: string } }[];
    expect(messages[0].role).toBe("user");
    expect(messages[0].content.text).toContain("karachi");
    expect(messages[0].content.text).toContain("list_notes");
  });
});