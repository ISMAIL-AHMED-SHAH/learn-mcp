// The outgoing request on its own: which addresses are refused, and that a signature is the standard one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { askEndpoint, checkAddress, isPublicIp, isSecret, post, sign } from "../src/webhook";
import { fakeInternet, SECRET } from "./receiver";

afterEach(() => vi.restoreAllMocks());

const target = { subscriptionId: "sub_1", url: "https://hooks.receiver.dev/a", secrets: [SECRET] };

describe("the address", () => {
  it.each([
    "http://hooks.receiver.dev/a", "ftp://hooks.receiver.dev", "nonsense", "https://user:pw@hooks.receiver.dev", "https://hooks.receiver.dev:8443/a",
    "https://127.0.0.1/a", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://[::ffff:10.0.0.1]/",
    "https://localhost/a", "https://db.internal/", "https://LOCALHOST./", "https://intranet/", `https://hooks.receiver.dev/${"a".repeat(2000)}`,
  ])("refuses %s", (url) => expect(checkAddress(url)).toBeTruthy());

  it("accepts an ordinary https address", () => expect(checkAddress(target.url)).toBeNull());

  it.each([
    "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fc00::1", "fd12::1", "fe80::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1", "2001::1", "2002:a00:1::", "3fff::1", "ff02::1", "", "x",
  ])("%s is not public", (ip) => expect(isPublicIp(ip)).toBe(false));

  it.each(["1.1.1.1", "172.15.0.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "2a00:1450:4001::1"])("%s is public", (ip) => expect(isPublicIp(ip)).toBe(true));

  it("sends nothing when only one of the name's addresses is private", async () => {
    const net = fakeInternet();
    net.addresses = ["93.184.216.34", "10.0.0.5"];
    expect(await post(target, "msg_1", {})).toEqual({ ok: false, error: "connection_refused", final: true });
    expect(net.posts).toEqual([]);
  });
});

describe("the request", () => {
  it("signs like the Standard Webhooks example", async () => {
    // The example from the standard's own reference libraries.
    expect(await sign("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330, '{"test": 2432232314}'))
      .toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });

  it("knows a good secret from a bad one", () => {
    expect(isSecret(SECRET)).toBe(true);
    for (const bad of ["", "whsec_", "whsec_c2hvcnQ=", SECRET.slice(6), "whsec_***", `whsec_${btoa("x".repeat(65))}`]) expect(isSecret(bad), bad).toBe(false);
  });

  it("never follows a redirect", async () => {
    const net = fakeInternet();
    net.answer = () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/" } });
    expect((await post(target, "msg_1", {})).ok).toBe(false);
    expect(net.posts).toHaveLength(1);
    expect(net.posts[0].redirect).toBe("manual");
  });

  it("an endpoint must repeat the random word", async () => {
    const net = fakeInternet();
    expect(await askEndpoint(target)).toBeNull();
    net.answer = () => new Response("ok");
    expect(await askEndpoint(target)).toBe("challenge_failed");
    net.answer = () => Response.json({ challenge: "guess" });
    expect(await askEndpoint(target)).toBe("challenge_failed");
    net.answer = () => new Response("secret page", { status: 500 });
    expect(await askEndpoint(target)).toBe("http_5xx"); // a category, never what the endpoint said
  });
});
