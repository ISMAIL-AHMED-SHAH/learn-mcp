// A stand-in for the internet: a DNS that knows every name, and a receiver that checks each signature the
// way a real one does and remembers what it got. Only the network is replaced, nothing of the server.
import { vi } from "vitest";
import { sign } from "../src/webhook";

export const SECRET = `whsec_${btoa("0123456789abcdef0123456789abcdef")}`;
export const SECRET_2 = `whsec_${btoa("another-secret-another-secret-00")}`;

// eslint-disable-next-line -- a received body has no fixed shape in the tests
export type Post = { url: string; headers: Headers; body: any; redirect: string; signedWith: string[] };

export function fakeInternet() {
  const net = {
    addresses: ["93.184.216.34"],
    posts: [] as Post[],
    answer: (p: Post): Response | Promise<Response> => (p.body.type === "verification" ? Response.json({ challenge: p.body.challenge }) : new Response("ok")),
    events: () => net.posts.filter((p) => p.body.eventId !== undefined),
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://cloudflare-dns.com/")) {
      const v6 = url.endsWith("type=AAAA");
      return Response.json({ Answer: net.addresses.filter((a) => a.includes(":") === v6).map((data) => ({ type: v6 ? 28 : 1, data })) });
    }
    const headers = new Headers(init?.headers);
    const text = String(init?.body);
    const signatures = (headers.get("webhook-signature") ?? "").split(" ");
    const signedWith: string[] = [];
    for (const secret of [SECRET, SECRET_2]) {
      if (signatures.includes(await sign(secret, headers.get("webhook-id")!, Number(headers.get("webhook-timestamp")), text))) signedWith.push(secret);
    }
    const received = { url, headers, body: JSON.parse(text), redirect: String(init?.redirect), signedWith };
    net.posts.push(received);
    return net.answer(received);
  });
  return net;
}
