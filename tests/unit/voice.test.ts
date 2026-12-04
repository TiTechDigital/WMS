import { describe, expect, it } from "vitest";
import { parseVoiceCommand as p, promptFor } from "@/lib/domain/voice";

describe("parseVoiceCommand", () => {
  it("reads locations spoken as digits, words and letters", () => {
    expect(p("location zero one zero one")).toEqual({ type: "location", value: "0101" });
    expect(p("Check 0 1 B 0 2")).toEqual({ type: "location", value: "01B02" });
    expect(p("location alpha one")).toEqual({ type: "location", value: "A1" });
    expect(p("location")).toEqual({ type: "unknown", heard: "location" });
  });
  it("confirms the full line or a spoken quantity", () => {
    for (const w of ["ready", "Confirm", "done", "OK"]) expect(p(w)).toEqual({ type: "confirm" });
    expect(p("five")).toEqual({ type: "confirm", qty: 5 });
    expect(p("quantity twelve")).toEqual({ type: "confirm", qty: 12 });
    expect(p("pick 3")).toEqual({ type: "confirm", qty: 3 });
    expect(p("one two")).toEqual({ type: "confirm", qty: 12 }); // digits spoken one by one
  });
  it("handles short picks, skip and repeat", () => {
    expect(p("short three")).toEqual({ type: "short", qty: 3 });
    expect(p("short")).toEqual({ type: "unknown", heard: "short" });
    expect(p("skip")).toEqual({ type: "skip" });
    expect(p("skip the thing")).toEqual({ type: "unknown", heard: "skip the thing" });
    expect(p("repeat")).toEqual({ type: "repeat" });
  });
  it("never guesses: noise and huge numbers are unknown", () => {
    expect(p("")).toEqual({ type: "unknown", heard: "" });
    expect(p("hello there")).toEqual({ type: "unknown", heard: "hello there" });
    expect(p("nine nine nine nine nine")).toEqual({ type: "unknown", heard: "nine nine nine nine nine" });
  });
  it("builds a readable prompt", () => {
    expect(promptFor({ locationCode: "ATL-A-01-02-B-01", quantity: 6, picked: 2, sku: "AB-1234" })).toBe("Go to 01 02 B 01. Pick 4 of AB 1234.");
  });
});
