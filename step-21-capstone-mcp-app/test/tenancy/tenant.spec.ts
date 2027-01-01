// The tenant helpers and the identity step.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { forTenant, type DbEnv } from "../../src/db";
import {
  resolveTenant, tenantObjectName,
} from "../../src/tenant";
import { setupTenancyAuth } from "./world";

beforeAll(setupTenancyAuth);

describe("tenantObjectName", () => {
  it("names a Durable Object per user", () => {
    expect(tenantObjectName({ orgId: "test-a", userId: "u-alice" })).toBe("org:test-a:user:u-alice");
    expect(() => tenantObjectName({ orgId: "test-a", userId: "u:alice" })).toThrow();
    expect(() => tenantObjectName({ orgId: "a:b", userId: "u" })).toThrow();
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

describe("forTenant", () => {
  // Hyperdrive gives the same connection to the next request, which may be another company's.
  it("sets the company for its own transaction only, never for the connection", async () => {
    await forTenant({ env: env as unknown as DbEnv, orgId: "test-a" }, async (query) => {
      const company = async () => (await query("select current_setting('app.tenant_id', true) as id"))[0].id;
      expect(await company()).toBe("test-a");
      await query("commit");
      expect(await company()).toBeFalsy();
    });
  });
});
