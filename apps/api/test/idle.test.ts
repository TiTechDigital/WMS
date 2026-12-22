import { describe, expect, it } from "vitest";
import { createIdleGate } from "../src/idle.js";

const MIN = 60_000;

describe("letting the database sleep", () => {
  const setup = () => {
    let t = 0;
    const gate = createIdleGate({ now: () => t });
    const ran: number[] = [];
    gate.add({ every: MIN, run: () => ran.push(t) });
    /** Advance minute by second, ticking like the real timer does. */
    const until = (end: number) => { for (; t <= end; t += 3000) gate.tick(); };
    return { gate, ran, until, at: () => t };
  };

  it("runs at start, then stays quiet until the hourly catch-up", () => {
    const { ran, until } = setup();
    until(59 * MIN);
    expect(ran.length).toBeLessThanOrEqual(2);
    const before = ran.length;
    until(62 * MIN);
    expect(ran.length).toBeGreaterThan(before);
  });

  it("runs on schedule while the app is in use, and stops two minutes after the last request", () => {
    const { gate, ran, until, at } = setup();
    until(10 * MIN);
    ran.length = 0;
    gate.touch();
    const touched = at();
    until(20 * MIN);
    expect(ran.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...ran)).toBeLessThan(touched + 2 * MIN);
  });
});
