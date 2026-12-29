// Runs before every test (vitest.config.ts). Tests share the same few people, and each person has one
// UserState object, so without this one test's writes would use up the next test's rate limit.
import { env } from "cloudflare:workers";
import { listDurableObjectIds, runInDurableObject } from "cloudflare:test";
import { beforeAll, beforeEach } from "vitest";
import { openDb, ownerUrl, setPlan } from "./helpers.db";

// Every saved order puts a message on the event queue, and Miniflare would handle it a second later, perhaps
// after the test file has ended. So the messages go nowhere here. test/events.spec.ts sets its own queue, and
// runs one test through the real one.
const nowhere = { send: async () => {}, sendBatch: async () => {} } as unknown as Queue;

// The test companies are on the biggest plan, so that a test about something else never meets the monthly limit.
// test/billing/ sets the plan it needs by itself.
let owner: Awaited<ReturnType<typeof openDb>> | null = null;
beforeAll(async () => {
  // A few test files need no database at all.
  if ((env as { OWNER_DATABASE_URL?: string }).OWNER_DATABASE_URL) owner = await openDb(ownerUrl());
});
beforeEach(async () => {
  for (const org of ["test-a", "test-b", "test-e"]) if (owner) await setPlan(owner.query, org, "team");
  (env as unknown as { EVENTS: Queue }).EVENTS = nowhere;
  for (const objects of [env.USER_STATE, env.COMPANY_USAGE] as DurableObjectNamespace[]) {
    for (const id of await listDurableObjectIds(objects)) {
      await runInDurableObject(objects.get(id), (_object, state) => state.storage.deleteAll());
    }
  }
});
