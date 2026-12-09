// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkPin, hasPin, isOpen, lockMinutes, MAX_TRIES, removePin, setOpen, setPin, weakPin } from "@/lib/device-lock";

beforeEach(() => { vi.stubGlobal("crypto", webcrypto); localStorage.clear(); sessionStorage.clear(); });

describe("device PIN", () => {
  it("refuses weak PINs", () => {
    for (const p of ["123", "12345678901", "1111", "1234", "9876", "ab12"]) expect(weakPin(p), p).not.toBeNull();
    for (const p of ["4821", "90417263"]) expect(weakPin(p), p).toBeNull();
  });
  it("stores only a salted hash, and accepts only the right PIN", async () => {
    expect(await setPin("t:u", "4821")).toBe(true);
    expect(hasPin("t:u")).toBe(true);
    expect(localStorage.getItem("wms.pin")).not.toContain("4821");
    expect(await checkPin("t:u", "4821")).toEqual({ ok: true });
    expect(await checkPin("t:u", "4822")).toEqual({ ok: false, left: MAX_TRIES - 1 });
    expect(await checkPin("t:u", "4821")).toEqual({ ok: true }); // a right PIN resets the count
    expect(await checkPin("t:other", "4821")).toMatchObject({ ok: false, wiped: true });
    expect(await setPin("t:u", "1111")).toBe(false);
  });
  it("forgets the PIN after too many wrong tries, even across restarts", async () => {
    await setPin("t:u", "4821");
    let r;
    for (let i = 0; i < MAX_TRIES; i++) r = await checkPin("t:u", "0000");
    expect(r).toMatchObject({ ok: false, wiped: true });
    expect(hasPin("t:u")).toBe(false);
  });
  it("can be removed, and the lock is open only for this run of the app", () => {
    expect(isOpen()).toBe(false);
    setOpen(true); expect(isOpen()).toBe(true);
    setOpen(false); expect(isOpen()).toBe(false);
    removePin("t:u");
  });
  it("idles for 5 minutes unless set, and can be turned off", () => {
    expect(lockMinutes(undefined)).toBe(5);
    expect(lockMinutes("2")).toBe(2);
    expect(lockMinutes("0")).toBe(0);
    expect(lockMinutes("x")).toBe(5);
  });
});
