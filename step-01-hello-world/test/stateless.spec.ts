import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// Sends one MCP tools/call request for `greet` straight to the Worker.
function callGreet(name: string, id: number): Promise<Response> {
  return exports.default.fetch(
    new Request("https://example.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "greet", arguments: { name } },
      }),
    }),
  );
}

describe("stateless MCP server", () => {
  it("answers 20 concurrent greet calls, each with its own name", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `User${i + 1}`);

    const responses = await Promise.all(names.map((n, i) => callGreet(n, i + 1)));
    const texts = await Promise.all(responses.map((r) => r.text()));

    texts.forEach((text, i) => {
      // The "!" matters: without it "User1" would also match "User10".
      expect(text, text).toContain(`Hello, ${names[i]}!`);
      // No other request's name may leak into this response.
      names.forEach((other, j) => {
        if (j !== i) expect(text).not.toContain(`Hello, ${other}!`);
      });
    });
  });
});