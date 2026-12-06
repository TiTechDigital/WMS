// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { cleanQueue, enqueue, flushQueue, readQueue, setQueueOwner } from "@/lib/offline-queue";

const call = { method: "POST", path: "/sites/s/counts/c/record", body: {}, locale: "en" };
beforeEach(() => { localStorage.clear(); setQueueOwner(null); });

describe("offline queue on a shared handheld", () => {
  it("tags changes with their author and replays them only for that author", async () => {
    setQueueOwner("tenant-a:user-a"); enqueue(call);
    setQueueOwner("tenant-b:user-b"); enqueue(call);
    expect(readQueue().map((c) => c.by)).toEqual(["tenant-a:user-a", "tenant-b:user-b"]);
    const sent: string[] = [];
    await flushQueue(async (c) => { sent.push(c.by!); return { ok: true, status: 200 }; });
    expect(sent).toEqual(["tenant-b:user-b"]); // Ann's change was not sent under Bob's sign-in
    expect(readQueue().map((c) => c.by)).toEqual(["tenant-a:user-a"]);
    setQueueOwner("tenant-a:user-a");
    await flushQueue(async () => ({ ok: true, status: 200 }));
    expect(readQueue()).toEqual([]);
  });
  it("cleanup keeps recent refused changes available to their account", () => {
    setQueueOwner("tenant-a:user-a"); enqueue(call); enqueue(call);
    const q = readQueue(); q[0].failed = "refused"; localStorage.setItem("wms.offlineQueue", JSON.stringify(q));
    setQueueOwner("tenant-b:user-b");
    cleanQueue();
    expect(readQueue()).toHaveLength(2);
    cleanQueue(Date.now() + 25 * 3600_000);
    expect(readQueue()).toHaveLength(0);
  });
});
