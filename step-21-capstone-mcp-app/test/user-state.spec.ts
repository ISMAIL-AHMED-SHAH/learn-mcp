// The Durable Object on its own: whose object it is, the exact limit, and the alarm. No Postgres.
import { env } from "cloudflare:workers";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { userStateOf } from "../src/tenant";
import { DRAFT_LIFE_MS, MAX_DRAFT_LINES, WINDOW_MS, WRITES_PER_MINUTE, type Draft } from "../src/user-state";

const of = (orgId: string, userId: string) => userStateOf(env, { orgId, userId });
const rice = { items: [{ sku: "RICE-25", quantity: 1 }] };
const everything = (stub: ReturnType<typeof of>) =>
  runInDurableObject(stub, async (_o, state) => ({ keys: [...state.storage.kv.list()].map(([k]) => k), alarm: await state.storage.getAlarm() }));
const makeOlder = (stub: ReturnType<typeof of>, ms: number) =>
  runInDurableObject(stub, (_o, { storage: { kv } }) => {
    const draft = kv.get<Draft>("draft");
    if (draft) kv.put("draft", { ...draft, updated_at: draft.updated_at - ms });
    kv.put("writes", (kv.get<number[]>("writes") ?? []).map((at) => at - ms));
  });

describe("whose object it is", () => {
  it("the same user id in two companies never shares an object", async () => {
    await of("test-a", "u-zoe").changeDraft(rice);
    for (let i = 0; i < WRITES_PER_MINUTE; i++) await of("test-a", "u-zoe").countWrite();
    expect(await of("test-e", "u-zoe").getDraft()).toBeNull();
    expect((await of("test-e", "u-zoe").countWrite()).allowed).toBe(true);
    expect((await of("test-a", "u-zoe").getDraft())!.items).toEqual(rice.items); // and the first one kept its own
  });

  it("two users of one company never share an object", async () => {
    await of("test-a", "u-alice").changeDraft(rice);
    expect(await of("test-a", "u-bob").getDraft()).toBeNull();
  });

  it("an id that could forge another name is refused", () => {
    expect(() => of("test-a", "x:user:u-bob")).toThrow();
    expect(() => of("test-a:user:u-bob", "x")).toThrow();
  });
});

describe("the rate limit", () => {
  it("lets exactly 20 of 60 truly simultaneous calls through", async () => {
    const answers = await Promise.all(Array.from({ length: 60 }, () => of("test-a", "u-alice").countWrite()));
    expect(answers.filter((a) => a.allowed)).toHaveLength(WRITES_PER_MINUTE);
  });

  it("says when to come back, and refused calls do not push that moment away", async () => {
    const alice = of("test-a", "u-alice");
    for (let i = 0; i < WRITES_PER_MINUTE; i++) await alice.countWrite();
    const first = await alice.countWrite();
    const second = await alice.countWrite();
    expect(second).toEqual(first);
    expect(first.allowed === false && first.retry_at - Date.now()).toBeGreaterThan(WINDOW_MS - 10_000);
    await makeOlder(alice, WINDOW_MS);
    expect((await alice.countWrite()).allowed).toBe(true);
  });
});

describe("the draft", () => {
  it("survives the object leaving memory", async () => {
    const alice = of("test-a", "u-alice");
    await alice.changeDraft({ supplier: "Lucky Traders", ...rice });
    await evictDurableObject(alice);
    expect(await alice.getDraft()).toMatchObject({ supplier: "Lucky Traders", items: rice.items });
  });

  it("sets quantities, takes a line out at 0, and keeps the rest", async () => {
    const alice = of("test-a", "u-alice");
    await alice.changeDraft({ items: [{ sku: "RICE-25", quantity: 1 }, { sku: "OIL-5", quantity: 2 }] });
    await alice.changeDraft({ items: [{ sku: "OIL-5", quantity: 5 }] });
    await alice.changeDraft({ items: [{ sku: "OIL-5", quantity: 5 }] }); // a repeated call
    await alice.changeDraft({ items: [{ sku: "RICE-25", quantity: 0 }] });
    expect((await alice.getDraft())!.items).toEqual([{ sku: "OIL-5", quantity: 5 }]);
  });

  it("refuses more lines than an order can have, and changes nothing", async () => {
    const alice = of("test-a", "u-alice");
    await alice.changeDraft(rice);
    const items = Array.from({ length: MAX_DRAFT_LINES }, (_, i) => ({ sku: `P${i}`, quantity: 1 }));
    expect(await alice.changeDraft({ items })).toEqual({ ok: false, reason: "too_many" });
    expect((await alice.getDraft())!.items).toEqual(rice.items);
  });

  it("is locked during a submit, and an old submit cannot clear a newer draft", async () => {
    const alice = of("test-a", "u-alice");
    await alice.changeDraft(rice);
    const old = (await alice.startSubmit())!;
    expect(await alice.changeDraft(rice)).toEqual({ ok: false, reason: "submitting" });
    expect(await alice.clearDraft()).toBe("submitting");
    expect((await alice.startSubmit())!.id).toBe(old.id); // a retry carries the same id
    await alice.finishSubmit(old.id, true);
    await alice.changeDraft(rice);
    await alice.finishSubmit(old.id, true); // arrives late
    expect((await alice.getDraft())!.id).not.toBe(old.id);
  });
});

describe("the alarm", () => {
  it("removes a draft left alone for 24 hours, and leaves nothing stored", async () => {
    const alice = of("test-a", "u-alice");
    await alice.countWrite();
    await alice.changeDraft(rice);
    await makeOlder(alice, DRAFT_LIFE_MS);
    expect(await runDurableObjectAlarm(alice)).toBe(true);
    expect(await everything(alice)).toEqual({ keys: [], alarm: null });
  });

  it("keeps a draft that was changed since, and sets itself again for that draft", async () => {
    const alice = of("test-a", "u-alice");
    await alice.changeDraft(rice);
    await makeOlder(alice, DRAFT_LIFE_MS - 60_000);
    const { updated_at } = (await alice.getDraft())!;
    await runDurableObjectAlarm(alice);
    expect((await alice.getDraft())!.items).toEqual(rice.items);
    expect((await everything(alice)).alarm).toBe(updated_at + DRAFT_LIFE_MS);
  });

  it("each change moves the alarm, and an object without a draft gets one too", async () => {
    const alice = of("test-a", "u-alice");
    await alice.countWrite();
    expect((await everything(alice)).alarm).toBeGreaterThan(Date.now());
    await alice.changeDraft(rice);
    expect((await everything(alice)).alarm).toBe((await alice.getDraft())!.updated_at + DRAFT_LIFE_MS);
  });

  it("does not reset the rate limit when it clears an old draft", async () => {
    const alice = of("test-a", "u-alice");
    await alice.changeDraft(rice);
    await makeOlder(alice, DRAFT_LIFE_MS);
    for (let i = 0; i < WRITES_PER_MINUTE; i++) await alice.countWrite();
    await runDurableObjectAlarm(alice);
    expect(await alice.getDraft()).toBeNull();
    expect((await alice.countWrite()).allowed).toBe(false);
  });
});
