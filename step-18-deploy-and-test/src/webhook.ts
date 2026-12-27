// Sending one signed POST to an address that a client gave us. Two dangers, and what is done about each:
//   the address leads somewhere it should not (SSRF)  checkAddress() and publicHost(), before EVERY request,
//                                                     and redirects are never followed
//   the address belongs to somebody who never asked   askEndpoint(): it must first repeat a random word
// Signatures follow Standard Webhooks (https://www.standardwebhooks.com), as the Events extension asks.

import { timingSafeEqual } from "node:crypto";

const TIMEOUT_MS = 5000;
const MAX_ANSWER_BYTES = 4096;

// The only words the client ever hears about a failed address. Its real answer is never passed on: that
// would let somebody use this server to look at pages they cannot reach themselves.
export type WebhookError = "connection_refused" | "timeout" | "http_4xx" | "http_5xx" | "challenge_failed";
export type Target = { subscriptionId: string; url: string; secrets: string[] };

// ---- The address ----------------------------------------------------------------------------------------

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|test|invalid|example|onion)$/;

// What is wrong with the address, or null. It needs no network.
export function checkAddress(href: string): string | null {
  if (href.length > 2000 || !URL.canParse(href)) return "The callback URL is not a valid URL";
  const url = new URL(href);
  if (url.protocol !== "https:") return "The callback URL must use https";
  if (url.username || url.password) return "The callback URL must not contain a user name or password";
  if (url.port) return "The callback URL must use the normal https port";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // URL turns every way to write an IPv4 address (0x7f.1, 2130706433) into the usual one.
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) return "The callback URL must use a host name, not an IP address";
  if (!host.includes(".") || LOCAL_NAMES.test(host)) return "The callback URL must use a public host name";
  return null;
}

const PRIVATE_V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
];
const toNumber = (ip: string) => ip.split(".").reduce((n, part) => n * 256 + Number(part), 0);

export function isPublicIp(ip: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    return !PRIVATE_V4.some(([base, bits]) => {
      const size = 2 ** (32 - bits);
      return Math.floor(toNumber(ip) / size) === Math.floor(toNumber(base) / size);
    });
  }
  // IPv6: only 2000::/3 is the public internet, minus the parts of it that are reserved or lead to IPv4.
  const [first, second] = ip.split(":").map((part) => parseInt(part || "0", 16));
  if (!(first >= 0x2000 && first <= 0x3fff)) return false;
  if (first === 0x2001 && (second < 0x200 || second === 0xdb8)) return false;
  return first !== 0x2002 && !(first === 0x3fff && second < 0x1000);
}

// Asks Cloudflare's public DNS where the name leads. EVERY address must be public. It is asked again before
// each delivery, because the owner of a name can point it somewhere else at any time.
// A Worker cannot tie its connection to the address that was checked, so a name that changes in the
// milliseconds in between is not caught here. See EVENTS.md.
export async function publicHost(href: string): Promise<boolean> {
  const name = new URL(href).hostname;
  const addresses: string[] = [];
  for (const [type, code] of [["A", 1], ["AAAA", 28]] as const) {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error("DNS did not answer");
    const { Answer = [] } = (await res.json()) as { Answer?: { type: number; data: string }[] };
    addresses.push(...Answer.filter((a) => a.type === code).map((a) => a.data));
  }
  return addresses.length > 0 && addresses.every(isPublicIp);
}

// ---- The signature --------------------------------------------------------------------------------------

function keyOf(secret: string): Uint8Array<ArrayBuffer> | null {
  if (!secret.startsWith("whsec_")) return null;
  try {
    const bytes = Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0));
    return bytes.length >= 24 && bytes.length <= 64 ? bytes : null;
  } catch {
    return null;
  }
}
export const isSecret = (secret: string): boolean => keyOf(secret) !== null;

export async function sign(secret: string, messageId: string, seconds: number, body: string): Promise<string> {
  const bytes = keyOf(secret);
  if (!bytes) throw new Error("Not a valid signing secret");
  const key = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${messageId}.${seconds}.${body}`));
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`;
}

// ---- The request ----------------------------------------------------------------------------------------

type Sent = { ok: true; answer: string } | { ok: false; error: WebhookError; final: boolean };

async function readStart(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  let text = "";
  const decoder = new TextDecoder();
  while (text.length < MAX_ANSWER_BYTES) {
    const { done, value } = await reader.read();
    if (done) return text;
    text += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
  return text;
}

// The time and the signature are new for each try, the message ID is not: the receiver uses it to drop copies.
export async function post(target: Target, messageId: string, message: unknown): Promise<Sent> {
  const body = JSON.stringify(message);
  const seconds = Math.floor(Date.now() / 1000);
  try {
    // The host may have moved since the subscription was made. This throws or refuses before anything is sent.
    if (checkAddress(target.url) || !(await publicHost(target.url))) return { ok: false, error: "connection_refused", final: true };
    const signatures = await Promise.all(target.secrets.map((secret) => sign(secret, messageId, seconds, body)));
    const res = await fetch(target.url, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "webhook-id": messageId,
        "webhook-timestamp": String(seconds),
        "webhook-signature": signatures.join(" "),
        "x-mcp-subscription-id": target.subscriptionId,
      },
      redirect: "manual", // a redirect could lead to an address that was never checked, so it is a failure
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = await readStart(res);
    if (res.ok) return { ok: true, answer };
    // 410: "I do not want this one". 413: too large, and it will not get smaller.
    return { ok: false, error: res.status >= 500 ? "http_5xx" : "http_4xx", final: res.status === 410 || res.status === 413 };
  } catch (error) {
    return { ok: false, error: (error as Error).name === "TimeoutError" ? "timeout" : "connection_refused", final: false };
  }
}

const sameText = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => new TextEncoder().encode(s));
  return x.byteLength === y.byteLength && timingSafeEqual(x, y);
};

// Does the owner of this address want our messages? Without it, anybody could point our events at a stranger.
export async function askEndpoint(target: Target): Promise<WebhookError | null> {
  const challenge = crypto.randomUUID();
  const sent = await post(target, `msg_verification_${crypto.randomUUID()}`, { type: "verification", challenge });
  if (!sent.ok) return sent.error;
  try {
    const { challenge: echoed } = JSON.parse(sent.answer) as { challenge?: unknown };
    return typeof echoed === "string" && sameText(echoed, challenge) ? null : "challenge_failed";
  } catch {
    return "challenge_failed";
  }
}
