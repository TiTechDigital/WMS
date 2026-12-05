// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { cleanQueue, enqueue, flushQueue, readQueue, setQueueOwner } from "@/lib/offline-queue";

const call = { method: "POST", path: "/sites/s/counts/c/record", body: {}, locale: "en" };
beforeEach(() => { localStorage.clear(); setQueueOwner(null); });

describe("offline queue on a shared handheld", () => {
  it("tags changes with their author and replays them only for that author", async () => {
    setQueueOwner("Ann@x.test"); enqueue(call);
    setQueueOwner("bob@x.test"); enqueue(call);
    expect(readQueue().map((c) => c.by)).toEqual(["ann@x.test", "bob@x.test"]);
    const sent: string[] = [];
    await flushQueue(async (c) => { sent.push(c.by!); return { ok: true, status: 200 }; });
    expect(sent).toEqual(["bob@x.test"]); // Ann's change was not sent under Bob's sign-in
    expect(readQueue().map((c) => c.by)).toEqual(["ann@x.test"]);
    setQueueOwner("ann@x.test");
    await flushQueue(async () => ({ ok: true, status: 200 }));
    expect(readQueue()).toEqual([]);
  });
  it("cleanup drops refused changes and other people's changes older than a day, keeping fresh ones", () => {
    setQueueOwner("ann@x.test"); enqueue(call); enqueue(call);
    const q = readQueue(); q[0].failed = "refused"; localStorage.setItem("wms.offlineQueue", JSON.stringify(q));
    setQueueOwner("bob@x.test");
    cleanQueue();
    expect(readQueue()).toHaveLength(1); // the refused one is gone, Ann's fresh one waits for Ann
    cleanQueue(Date.now() + 25 * 3600_000);
    expect(readQueue()).toHaveLength(0);
  });
});
