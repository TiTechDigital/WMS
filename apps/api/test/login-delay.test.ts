import { describe, expect, it } from "vitest";
import { createLoginDelay } from "../src/login-delay.js";

describe("progressive login delay", () => {
  it("doubles with each recent failure, up to a cap, per what was typed", () => {
    let t = 0;
    const d = createLoginDelay(300, 4000, 600_000, () => t);
    expect([1, 2, 3, 4, 5, 6].map(() => d.failure("acme:a@x.test"))).toEqual([300, 600, 1200, 2400, 4000, 4000]);
    expect(d.failure("acme:other@x.test")).toBe(300); // another account is not affected
  });
  it("the same delay for an account that does not exist (it is keyed by the input)", () => {
    const d = createLoginDelay(300);
    expect([d.failure("acme:real@x.test"), d.failure("acme:ghost@x.test")]).toEqual([300, 300]);
  });
  it("forgets after the window, resets on success, and can be switched off", () => {
    let t = 0;
    const d = createLoginDelay(300, 4000, 1000, () => t);
    d.failure("k"); d.failure("k"); t = 5000;
    expect(d.failure("k")).toBe(300);
    d.success("k");
    expect(d.failure("k")).toBe(300);
    expect(createLoginDelay(0).failure("k")).toBe(0);
  });
});
