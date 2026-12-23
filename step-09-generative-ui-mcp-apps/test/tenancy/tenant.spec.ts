// The tenant helpers and the identity step. No Postgres needed: only the sign-in database.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import {
  envelopeOf, parseEnvelope, recheckEnvelope, resolveTenant, tenantKey, tenantObjectName,
} from "../../src/tenant";
import { setupTenancyAuth } from "./world";

beforeAll(setupTenancyAuth);

describe("tenantKey", () => {
  it("always starts with the company", () => {
    expect(tenantKey({ orgId: "test-a" }, "settings")).toBe("org:test-a:settings");
    expect(tenantKey({ orgId: "test-a" }, "report", "2026.q1")).toBe("org:test-a:report:2026.q1");
  });

  it("refuses an id or a part that could forge another company's key", () => {
    for (const orgId of ["", "a:b", "a b", "../x", "x".repeat(65), "org:test-b"]) {
      expect(() => tenantKey({ orgId }, "settings"), JSON.stringify(orgId)).toThrow();
    }
    for (const part of ["", "b:settings", "a/b", "a b", "x".repeat(101), "*"]) {
      expect(() => tenantKey({ orgId: "test-a" }, part), JSON.stringify(part)).toThrow();
    }
    expect(() => tenantKey({ orgId: "test-a" })).toThrow();
  });
});

describe("tenantObjectName", () => {
  it("names a Durable Object per user, or one per company", () => {
    expect(tenantObjectName({ orgId: "test-a", userId: "u-alice" })).toBe("org:test-a:user:u-alice");
    expect(tenantObjectName({ orgId: "test-a", userId: "u-alice" }, "company")).toBe("org:test-a");
    expect(() => tenantObjectName({ orgId: "test-a", userId: "u:alice" })).toThrow();
    expect(() => tenantObjectName({ orgId: "a:b", userId: "u" }, "company")).toThrow();
  });
});

describe("the envelope for background work", () => {
  const ctx = { orgId: "test-a", userId: "u-bob", requestId: "r-1" };

  it("round-trips, and untrusted messages are checked", () => {
    expect(parseEnvelope(envelopeOf(ctx))).toEqual(ctx);
    for (const bad of [null, "x", 5, {}, { ...ctx, orgId: 7 }, { ...ctx, orgId: "a:b" }, { ...ctx, userId: "" }, { ...ctx, requestId: "x".repeat(101) }]) {
      expect(parseEnvelope(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("is re-checked against the CURRENT membership", async () => {
    expect(await recheckEnvelope(env.AUTH_DB, ctx)).toEqual({ ok: true, role: "member" });
    expect((await recheckEnvelope(env.AUTH_DB, { ...ctx, orgId: "test-b" })).ok).toBe(false); // never a member
    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2').bind("u-bob", "test-a").run();
    expect((await recheckEnvelope(env.AUTH_DB, ctx)).ok).toBe(false); // removed after the work was queued
  });
});

describe("resolveTenant", () => {
  const refused = async (claims: Record<string, unknown>) => {
    const r = await resolveTenant(claims, env);
    expect(r.ok, JSON.stringify(claims)).toBe(false);
    return r;
  };

  it("refuses a token without a company or a user", async () => {
    await refused({ sub: "u-alice" });
    await refused({ org_id: "test-a" });
    await refused({ sub: 5, org_id: "test-a" });
  });

  it("refuses someone who is not a member of the company in the token", async () => {
    const r = await refused({ sub: "u-alice", org_id: "test-e" }); // alice is in A only
    expect(r).toMatchObject({ ok: false, status: 403 });
    await refused({ sub: "u-gina", org_id: "test-a" }); // a real user, in no company
    await refused({ sub: "u-alice", org_id: "test-a:settings" });
  });
});
