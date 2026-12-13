import { afterEach, describe, expect, it, vi } from "vitest";
import { createMetadataFetcher, parseAllowedHosts } from "../src/cimd-fetch";

const hosts = parseAllowedHosts("chatgpt.com,claude.ai");
const GOOD = "https://chatgpt.com/oauth/client.json";

afterEach(() => vi.restoreAllMocks());

function stubFetch(res: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(res);
}

describe("client metadata fetcher", () => {
  for (const status of [301, 302, 303, 307, 308]) {
    it(`refuses a ${status} redirect`, async () => {
      stubFetch(new Response(null, { status, headers: { location: "https://evil.example/x" } }));
      await expect(createMetadataFetcher(hosts)(GOOD)).rejects.toThrow(/redirect/);
    });
  }

  it("lets 304 Not Modified through, because Better Auth revalidates with If-None-Match", async () => {
    stubFetch(new Response(null, { status: 304 }));
    const res = await createMetadataFetcher(hosts)(GOOD, { headers: { "if-none-match": '"abc"' } });
    expect(res.status).toBe(304);
  });

  it("asks fetch not to follow redirects", async () => {
    const spy = stubFetch(new Response("{}", { status: 200 }));
    await createMetadataFetcher(hosts)(GOOD);
    const sent = spy.mock.calls[0][0] as Request;
    expect(sent.redirect).toBe("manual");
  });

  it("returns a normal small document", async () => {
    stubFetch(new Response('{"client_id":"x"}', { status: 200, headers: { "content-type": "application/json" } }));
    const res = await createMetadataFetcher(hosts)(GOOD);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ client_id: "x" });
  });

  it("refuses a document that is too large", async () => {
    stubFetch(new Response("x".repeat(70 * 1024), { status: 200 }));
    await expect(createMetadataFetcher(hosts)(GOOD)).rejects.toThrow(/too large/);
  });

  it("never calls fetch for a host that is not on the allowlist", async () => {
    const spy = stubFetch(new Response("{}"));
    await expect(createMetadataFetcher(hosts)("https://evil.example/client.json")).rejects.toThrow(/allowlist/);
    expect(spy).not.toHaveBeenCalled();
  });
});