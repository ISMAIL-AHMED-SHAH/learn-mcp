// Runs before every test (vitest.config.ts). Tests share the same few people, and each person has one
// UserState object, so without this one test's writes would use up the next test's rate limit.
import { env } from "cloudflare:workers";
import { listDurableObjectIds, runInDurableObject } from "cloudflare:test";
import { beforeEach } from "vitest";

beforeEach(async () => {
  for (const id of await listDurableObjectIds(env.USER_STATE)) {
    await runInDurableObject(env.USER_STATE.get(id), (_object, state) => state.storage.deleteAll());
  }
});
