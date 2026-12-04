import { describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "@/lib/api-client";

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("api client", () => {
  it("signs in, then loads the user from /auth/me", async () => {
    const f = vi.fn((url: string) => reply(200, url.endsWith("/me") ? { id: "u1", name: "Ann" } : { ok: true }));
    const u = await createApi({ fetch: f as never }).login("acme", "a@b.co", "pw");
    expect(u).toMatchObject({ name: "Ann" });
    expect(f.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(["/api/auth/login", "/api/auth/me"]);
  });
  it("sends JSON with credentials to the /api prefix", async () => {
    const f = vi.fn(() => reply(200, { id: "u1" }));
    await createApi({ fetch: f as never }).login("acme", "a@b.co", "pw");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/auth/login");
    expect(init).toMatchObject({ method: "POST", credentials: "include", body: JSON.stringify({ tenant: "acme", email: "a@b.co", password: "pw" }) });
  });
  it("turns error responses into ApiError with the server's code", async () => {
    const api = createApi({ fetch: (() => reply(409, { error: "insufficient_stock", message: "Only 3 on hand" })) as never });
    const e = await api.orderAction("s", "o", "allocate").catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 409, code: "insufficient_stock", message: "Only 3 on hand" });
  });
  it("adds an idempotency key to stock movements, and keeps a caller's key", async () => {
    const f = vi.fn(() => reply(201, {}));
    const api = createApi({ fetch: f as never });
    await api.moveStock("s", { productId: "p", locationId: "l", delta: 1, reason: "r" });
    await api.moveStock("s", { productId: "p", locationId: "l", delta: 1, reason: "r", idempotencyKey: "fixed-key-1" });
    const keys = f.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string).idempotencyKey);
    expect(keys[0]).toMatch(/.{8,}/);
    expect(keys[1]).toBe("fixed-key-1");
  });
  it("handles empty bodies", async () => {
    const api = createApi({ fetch: (() => Promise.resolve(new Response(null, { status: 204 }))) as never });
    await expect(api.logout()).resolves.toEqual({});
  });
});
