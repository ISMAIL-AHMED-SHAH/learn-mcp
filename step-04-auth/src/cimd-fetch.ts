// Fetches a client's metadata document (CIMD) for Better Auth on Cloudflare Workers.
// Workers cannot pin the IP address of a connection, so the safeguard here is a strict
// allowlist of hosts we trust, plus https only, no redirects, a timeout and a size limit.

const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5000;

export function parseAllowedHosts(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isAllowedMetadataUrl(href: string, hosts: Set<string>): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password || url.port) return false;
  return hosts.has(url.hostname.toLowerCase());
}

async function readLimited(res: Response): Promise<string> {
  if (Number(res.headers.get("content-length") ?? "0") > MAX_BYTES) {
    await res.body?.cancel();
    throw new Error("Client metadata document is too large");
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error("Client metadata document is too large");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export function createMetadataFetcher(hosts: Set<string>) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, { ...init, redirect: "manual" });
    if (!isAllowedMetadataUrl(req.url, hosts)) {
      throw new Error("Client metadata URL is not on the allowlist");
    }
    const res = await fetch(req, { signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS) });
    // Refuse every redirect, but let 304 Not Modified through: Better Auth revalidates
    // a cached document with If-None-Match.
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      await res.body?.cancel();
      throw new Error(`Client metadata fetch refused a redirect (${res.status})`);
    }
    if (res.status === 204 || res.status === 205 || res.status === 304) return res;
    const text = await readLimited(res);
    const headers = new Headers(res.headers);
    headers.delete("content-encoding");
    headers.delete("content-length");
    return new Response(text, { status: res.status, statusText: res.statusText, headers });
  };
}