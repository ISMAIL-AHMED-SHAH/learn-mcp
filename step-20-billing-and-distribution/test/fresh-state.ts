// Runs before every test (vitest.config.ts). Tests share the same few people, and each person has one
// UserState object, so without this one test's writes would use up the next test's rate limit.
import { env } from "cloudflare:workers";
import { listDurableObjectIds, runInDurableObject } from "cloudflare:test";
import { beforeEach } from "vitest";

// Every saved order puts a message on the event queue, and Miniflare would handle it a second later, perhaps
// after the test file has ended. So the messages go nowhere here. test/events.spec.ts sets its own queue, and
// runs one test through the real one.
const nowhere = { send: async () => {}, sendBatch: async () => {} } as unknown as Queue;

beforeEach(async () => {
  (env as unknown as { EVENTS: Queue }).EVENTS = nowhere;
  for (const id of await listDurableObjectIds(env.USER_STATE)) {
    await runInDurableObject(env.USER_STATE.get(id), (_object, state) => state.storage.deleteAll());
  }
});
