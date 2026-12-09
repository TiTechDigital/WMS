import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor" | "Viewer") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const url = (p: string) => `/sites/${ctx.world.siteId}${p}`;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const ALL = (...r: [string, string][]) => Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), r]));
const RULES = { timezone: "UTC", hours: ALL(["08:00", "12:00"]), notifyEmail: "", alertDetention: true, slotMinutes: 60, leadHours: 1, maxDaysAhead: 30, graceMinutes: 30, freeMinutes: 120 };

async function setup(doors = 2) {
  const sup = await as("Supervisor");
  for (let i = 1; i <= doors; i++) await ctx.db.query("INSERT INTO locations(tenant_id, site_id, code, type) VALUES ($1,$2,$3,'dock')", [ctx.world.tenantId, ctx.world.siteId, `D-${i}`]);
  expect((await ctx.app.inject({ method: "PUT", url: url("/dock-settings"), headers: { cookie: sup }, payload: RULES })).statusCode).toBe(200);
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: object, cookie = sup) => ctx.app.inject({ method, url: url(path), headers: { cookie }, payload });
  const link = async (extra: object = {}) => {
    const r = await call("POST", "/dock-links", { label: "DHL", carrier: "DHL", ...extra });
    expect(r.statusCode).toBe(201);
    return r.json().token as string;
  };
  const pub = (method: "GET" | "POST", path: string, payload?: object) => ctx.app.inject({ method, url: `/public/dock${path}`, payload });
  return { sup, call, link, pub };
}
const at = (n: number, hh: string) => `${day(n)}T${hh}:00.000Z`;

describe("dock slots and staff booking", () => {
  it("offers the slots the rules allow and counts the free doors", async () => {
    const s = await setup(2);
    const r = (await s.call("GET", `/dock-slots?date=${day(3)}`)).json();
    expect(r.slots.map((x: { start: string }) => x.start.slice(11, 16))).toEqual(["08:00", "09:00", "10:00", "11:00"]);
    expect(r.slots.every((x: { freeDoors: number }) => x.freeDoors === 2)).toBe(true);
    expect((await s.call("GET", `/dock-slots?date=${day(3)}&slots=2`)).json().slots.map((x: { start: string }) => x.start.slice(11, 16))).toEqual(["08:00", "09:00", "10:00"]); // 2 hours must end by 12:00
    expect((await s.call("GET", `/dock-slots?date=${day(60)}`)).json().slots).toEqual([]); // beyond the booking horizon
    await s.call("PUT", "/dock-settings", { ...RULES, hours: {} });
    expect((await s.call("GET", `/dock-slots?date=${day(3)}`)).json().slots).toEqual([]); // closed
  });

  it("books the least busy door, never double-books, and frees the slot when cancelled", async () => {
    const s = await setup(2);
    const book = (hh: string) => s.call("POST", "/dock-bookings", { start: at(3, hh), direction: "inbound", carrier: "UPS", plate: "AB123CD", pallets: 4 });
    const a = await book("09:00"), b = await book("09:00"), c = await book("09:00");
    expect([a.statusCode, b.statusCode, c.statusCode]).toEqual([201, 201, 409]);
    expect([a.json().door, b.json().door].sort()).toEqual(["D-1", "D-2"]);
    expect(a.json().number).toBe("DOCK-0001");
    expect((await s.call("GET", `/dock-slots?date=${day(3)}`)).json().slots.find((x: { start: string }) => x.start.includes("T09:00")).freeDoors).toBe(0);
    expect((await s.call("POST", `/dock-appointments/${a.json().id}/status`, { status: "cancelled" })).statusCode).toBe(200);
    expect((await book("09:00")).statusCode).toBe(201);
    expect((await s.call("POST", "/dock-bookings", { start: at(3, "09:00"), direction: "inbound", carrier: "X" }, await as("Operator"))).statusCode).toBe(403);
  });

  it("links a booking to an ASN and moves it to another window", async () => {
    const s = await setup(1);
    await ctx.app.inject({ method: "POST", url: url("/inbound"), headers: { cookie: s.sup }, payload: { number: "ASN-9", lines: [{ productId: ctx.world.productId, quantity: 5 }] } });
    const a = (await s.call("POST", "/dock-bookings", { start: at(3, "08:00"), direction: "inbound", carrier: "UPS", inboundNumber: "ASN-9" })).json();
    expect((await s.call("POST", "/dock-bookings", { start: at(3, "08:00"), direction: "inbound", carrier: "UPS", inboundNumber: "NOPE" })).statusCode).toBe(404);
    const m = await s.call("POST", `/dock-appointments/${a.id}/reschedule`, { start: at(3, "10:00") });
    expect(m.statusCode).toBe(200);
    const rows = (await ctx.db.query("SELECT number, status, start_at, inbound_id IS NOT NULL AS asn FROM dock_appointments ORDER BY number")).rows;
    expect(rows.map((r) => [r.number, r.status, r.asn])).toEqual([["DOCK-0001", "cancelled", true], ["DOCK-0002", "scheduled", true]]);
    expect((await s.call("GET", `/dock-slots?date=${day(3)}`)).json().slots.map((x: { start: string; freeDoors: number }) => [x.start.slice(11, 13), x.freeDoors])).toEqual([["08", 1], ["09", 1], ["10", 0], ["11", 1]]);
  });
});

describe("carrier booking page (public link)", () => {
  it("books without an account, hides the doors, and checks the rules", async () => {
    const s = await setup(1);
    const token = await s.link();
    const info = (await s.pub("GET", `/${token}`)).json();
    expect(info).toMatchObject({ carrier: "DHL", direction: "both", rules: { slotMinutes: 60, hours: { "1": [["08:00", "12:00"]] } } });
    const slots = (await s.pub("GET", `/${token}/slots?date=${day(3)}`)).json().slots;
    expect(slots[0]).toEqual({ start: expect.any(String), end: expect.any(String), free: true });
    const go = (start: string, extra: object = {}) => s.pub("POST", `/${token}/book`, { start, direction: "inbound", contactEmail: "dispatch@dhl.example", pallets: 3, ...extra });
    expect((await go(at(3, "08:30"))).json().error).toBe("slot_not_offered"); // off the slot grid
    expect((await go(at(3, "14:00"))).json().error).toBe("slot_not_offered"); // after closing
    expect((await go(at(60, "09:00"))).json().error).toBe("slot_not_offered"); // too far ahead
    expect((await go(at(3, "09:00"), { contactEmail: "" })).json().error).toBe("contact_required");
    const ok = await go(at(3, "09:00"));
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({ number: "DOCK-0001", cancelCode: expect.stringMatching(/^[0-9A-F]{10}$/) });
    expect(ok.json().door).toBeUndefined();
    expect((await go(at(3, "09:00"))).statusCode).toBe(409); // the only door is taken
    expect((await s.pub("GET", `/${token}/slots?date=${day(3)}`)).json().slots.find((x: { start: string }) => x.start.includes("T09:00")).free).toBe(false);
    expect((await ctx.db.query("SELECT carrier, booked_by, pallets, contact_email FROM dock_appointments")).rows).toEqual([{ carrier: "DHL", booked_by: "carrier", pallets: 3, contact_email: "dispatch@dhl.example" }]);
  });

  it("cancels only with the right code, and the slot is free again", async () => {
    const s = await setup(1);
    const token = await s.link();
    const b = (await s.pub("POST", `/${token}/book`, { start: at(3, "10:00"), direction: "outbound", contactPhone: "+39 333 1" })).json();
    expect((await s.pub("POST", `/${token}/cancel`, { number: b.number, cancelCode: "WRONGCODE1" })).statusCode).toBe(404);
    expect((await s.pub("POST", `/${token}/cancel`, { number: "DOCK-9999", cancelCode: b.cancelCode })).statusCode).toBe(404);
    expect((await s.pub("POST", `/${token}/cancel`, { number: b.number, cancelCode: b.cancelCode.toLowerCase() })).json()).toEqual({ status: "cancelled" });
    expect((await s.pub("POST", `/${token}/cancel`, { number: b.number, cancelCode: b.cancelCode })).statusCode).toBe(409); // already cancelled
    expect((await s.pub("GET", `/${token}/slots?date=${day(3)}`)).json().slots.every((x: { free: boolean }) => x.free)).toBe(true);
    // A code from one link does not cancel another link's booking.
    const other = await s.link({ label: "GLS", carrier: "GLS" });
    const b2 = (await s.pub("POST", `/${token}/book`, { start: at(3, "10:00"), direction: "outbound", contactPhone: "1" })).json();
    expect((await s.pub("POST", `/${other}/cancel`, { number: b2.number, cancelCode: b2.cancelCode })).statusCode).toBe(404);
  });

  it("refuses bad, forged and switched-off links, and caps open bookings per link", async () => {
    const s = await setup(3);
    const token = await s.link({ maxOpen: 2 });
    expect((await s.pub("GET", `/${token.slice(0, -3)}abc`)).statusCode).toBe(404);
    expect((await s.pub("GET", `/00000000-0000-0000-0000-000000000000.${"a".repeat(30)}`)).statusCode).toBe(404);
    const b = (h: string) => s.pub("POST", `/${token}/book`, { start: at(3, h), direction: "inbound", contactPhone: "1" });
    expect([(await b("08:00")).statusCode, (await b("09:00")).statusCode, (await b("10:00")).statusCode]).toEqual([201, 201, 429]);
    const id = token.split(".")[0];
    expect((await s.call("POST", `/dock-links/${id}/active`, { active: false })).statusCode).toBe(200);
    expect((await s.pub("GET", `/${token}`)).statusCode).toBe(403);
    expect((await s.pub("POST", `/${token}/book`, { start: at(3, "11:00"), direction: "inbound", contactPhone: "1" })).statusCode).toBe(403);
    expect((await s.call("GET", "/dock-links", undefined, await as("Operator"))).statusCode).toBe(403);
    expect((await s.call("GET", "/dock-links")).json().links).toMatchObject([{ label: "DHL", active: false, open: 2, maxOpen: 2 }]);
  });

  it("asks a link without a fixed carrier for the company name, and a one-way link fixes the direction", async () => {
    const s = await setup(1);
    const open = await s.link({ carrier: "", label: "Anyone", direction: "inbound" });
    const r = await s.pub("POST", `/${open}/book`, { start: at(3, "08:00"), contactPhone: "1" });
    expect(r.json().error).toBe("carrier_required");
    const ok = await s.pub("POST", `/${open}/book`, { start: at(3, "08:00"), contactPhone: "1", carrier: "Small Haulage" });
    expect(ok.statusCode).toBe(201);
    expect((await ctx.db.query("SELECT carrier, direction FROM dock_appointments")).rows).toEqual([{ carrier: "Small Haulage", direction: "inbound" }]);
  });
});

describe("yard", () => {
  it("follows a truck from the gate to the door and measures waiting, time on site and detention", async () => {
    const s = await setup(2);
    const a = (await s.call("POST", "/dock-bookings", { start: at(0, "08:00"), direction: "inbound", carrier: "UPS" })).json();
    // The booking is today; bend the clock on the row instead of waiting.
    await ctx.db.query("UPDATE dock_appointments SET start_at = now() - interval '10 minutes', end_at = now() + interval '50 minutes' WHERE id = $1", [a.id]);
    const yard = async () => (await s.call("GET", "/dock-yard")).json();
    expect((await s.call("POST", `/dock-appointments/${a.id}/dock`, {})).statusCode).toBe(409); // not at the gate yet
    expect((await yard()).expected.map((x: { number: string }) => x.number)).toEqual(["DOCK-0001"]);
    expect((await s.call("POST", `/dock-appointments/${a.id}/check-in`, { plate: "AB123CD", driver: "Mario", yardSpot: "P3" })).json()).toEqual({ status: "checked_in" });
    const gate = (await yard()).atGate;
    expect(gate).toMatchObject([{ number: "DOCK-0001", plate: "AB123CD", driver: "Mario", yardSpot: "P3" }]);
    expect(gate[0].lateMin).toBeGreaterThanOrEqual(9);
    await ctx.db.query("UPDATE dock_appointments SET checked_in_at = now() - interval '150 minutes', start_at = now() - interval '190 minutes', end_at = now() - interval '130 minutes' WHERE id = $1", [a.id]); // 2.5 h on site, 40 min after its slot
    expect((await s.call("POST", `/dock-appointments/${a.id}/dock`, {})).statusCode).toBe(200);
    expect((await s.call("POST", `/dock-appointments/${a.id}/dock`, {})).statusCode).toBe(409);
    expect((await yard()).atDoor).toHaveLength(1);
    expect((await s.call("POST", `/dock-appointments/${a.id}/status`, { status: "completed" })).statusCode).toBe(200);
    const m = (await s.call("GET", "/dock-metrics?days=7")).json();
    expect(m.totals).toMatchObject({ booked: 1, completed: 1, arrived: 1, noShows: 0, onTimePct: 0, detentionMin: 30 }); // 150 min on site, 120 free; checked in 40 min after its slot start, grace is 30 = late
    expect(m.carriers[0]).toMatchObject({ carrier: "UPS", avgOnSiteMin: 150, detentionMin: 30 });
  });

  it("marks late bookings as no-shows, frees their door, and still accepts a late truck if the door is free", async () => {
    const s = await setup(1);
    const a = (await s.call("POST", "/dock-bookings", { start: at(1, "08:00"), direction: "inbound", carrier: "UPS" })).json();
    await ctx.db.query("UPDATE dock_appointments SET start_at = now() - interval '2 hours', end_at = now() - interval '1 hour' WHERE id = $1", [a.id]);
    await s.call("GET", "/dock-yard");
    expect((await ctx.db.query("SELECT status FROM dock_appointments")).rows[0].status).toBe("no_show");
    const m = (await s.call("GET", "/dock-metrics?days=7")).json();
    expect(m.totals).toMatchObject({ noShows: 1, noShowPct: 100 });
    expect((await s.call("POST", `/dock-appointments/${a.id}/check-in`, {})).json()).toEqual({ status: "checked_in" });
  });

  it("needs the dock role for rules, yard actions and links", async () => {
    const s = await setup(1);
    const op = await as("Operator");
    expect((await s.call("PUT", "/dock-settings", RULES, op)).statusCode).toBe(403);
    expect((await s.call("POST", "/dock-settings", {}, op)).statusCode).toBe(404);
    expect((await s.call("PUT", "/dock-settings", { ...RULES, hours: ALL(["12:00", "08:00"]) })).statusCode).toBe(400);
    expect((await s.call("PUT", "/dock-settings", { ...RULES, timezone: "Mars/Base" })).statusCode).toBe(400);
    expect((await s.call("GET", "/dock-settings", undefined, op)).json().settings.slotMinutes).toBe(60);
  });
});


describe("opening hours per day, closures and holidays", () => {
  it("uses different hours on different days, with a break in the middle", async () => {
    const s = await setup(1);
    const d3 = day(3), wd = ((new Date(`${d3}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const other = day(4), wd2 = ((new Date(`${other}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const hours = { [String(wd)]: [["08:00", "10:00"], ["13:00", "15:00"]], [String(wd2)]: [["06:00", "08:00"]] };
    expect((await s.call("PUT", "/dock-settings", { ...RULES, hours })).statusCode).toBe(200);
    const hh = async (d: string) => (await s.call("GET", `/dock-slots?date=${d}`)).json().slots.map((x: { start: string }) => x.start.slice(11, 16));
    expect(await hh(d3)).toEqual(["08:00", "09:00", "13:00", "14:00"]);
    expect(await hh(other)).toEqual(["06:00", "07:00"]);
    expect(await hh(day(5))).toEqual([]); // no hours that weekday: closed
    expect((await s.call("PUT", "/dock-settings", { ...RULES, hours: { "1": [["08:00", "12:00"], ["11:00", "15:00"]] } })).statusCode).toBe(400); // overlapping ranges
    // The carrier page follows the same hours and the lunch break cannot be booked.
    const token = await s.link();
    expect((await s.pub("POST", `/${token}/book`, { start: at(3, "11:00"), direction: "inbound", contactPhone: "1" })).json().error).toBe("slot_not_offered");
    expect((await s.pub("POST", `/${token}/book`, { start: at(3, "13:00"), direction: "inbound", contactPhone: "1" })).statusCode).toBe(201);
  });

  it("closes a whole day or part of a day, and adds the Italian holidays of a year", async () => {
    const s = await setup(1);
    expect((await s.call("POST", "/dock-closures", { day: day(3), label: "Inventory" })).statusCode).toBe(201);
    expect((await s.call("POST", "/dock-closures", { day: day(3), label: "again" })).statusCode).toBe(409);
    expect((await s.call("GET", `/dock-slots?date=${day(3)}`)).json().slots).toEqual([]);
    expect((await s.call("POST", "/dock-closures", { day: day(4), from: "09:00", to: "11:00", label: "Meeting" })).statusCode).toBe(201);
    expect((await s.call("POST", "/dock-closures", { day: day(4), from: "11:00", to: "09:00" })).statusCode).toBe(400);
    expect((await s.call("GET", `/dock-slots?date=${day(4)}`)).json().slots.map((x: { start: string }) => x.start.slice(11, 13))).toEqual(["08", "11"]); // 09:00 and 10:00 overlap the meeting
    const token = await s.link();
    expect((await s.pub("POST", `/${token}/book`, { start: at(3, "09:00"), direction: "inbound", contactPhone: "1" })).json().error).toBe("slot_not_offered");
    const list = (await s.call("GET", "/dock-closures")).json().closures;
    expect(list).toMatchObject([{ day: day(3), label: "Inventory", from: null }, { day: day(4), from: "09:00", to: "11:00" }]);
    expect((await s.call("DELETE", `/dock-closures/${list[0].id}`)).statusCode).toBe(200);
    expect((await s.call("GET", `/dock-slots?date=${day(3)}`)).json().slots.length).toBe(4);
    const y = new Date().getUTCFullYear() + 1;
    expect((await s.call("POST", "/dock-closures/holidays", { year: y })).json().added).toBe(11);
    expect((await s.call("POST", "/dock-closures/holidays", { year: y })).json().added).toBe(0); // idempotent
    const all = (await ctx.db.query("SELECT to_char(day, 'MM-DD') AS d, label FROM dock_closures WHERE label <> '' AND day >= $1 ORDER BY day", [`${y}-01-01`])).rows;
    expect(all.map((r) => r.d)).toContain("12-25");
    expect(all.find((r) => r.label === "Lunedì dell'Angelo")).toBeTruthy();
    expect((await s.call("POST", "/dock-closures", { day: day(3) }, await as("Operator"))).statusCode).toBe(403);
  });

  it("computes Easter Monday correctly", async () => {
    const { italianHolidays } = await import("../src/services/dock.js");
    const pasquetta = (y: number) => italianHolidays(y).find((h) => h.label === "Lunedì dell'Angelo")!.day;
    expect(pasquetta(2025)).toBe("2025-04-21");
    expect(pasquetta(2026)).toBe("2026-04-06");
    expect(pasquetta(2027)).toBe("2027-03-29");
  });
});

describe("doors reserved for a direction", () => {
  it("offers and books only the doors that serve the direction", async () => {
    const s = await setup(2); // D-1 and D-2
    const doors = (await s.call("GET", "/dock-doors")).json().doors;
    expect(doors.map((d: { code: string; direction: string }) => [d.code, d.direction])).toEqual([["D-1", "both"], ["D-2", "both"]]);
    expect((await s.call("PUT", `/dock-doors/${doors[0].id}`, { direction: "inbound" })).statusCode).toBe(200);
    expect((await s.call("PUT", `/dock-doors/${doors[1].id}`, { direction: "outbound" })).statusCode).toBe(200);
    expect((await s.call("PUT", `/dock-doors/${ctx.world.locationId}`, { direction: "inbound" })).statusCode).toBe(404); // not a dock
    const free = async (dir: string) => (await s.call("GET", `/dock-slots?date=${day(3)}&direction=${dir}`)).json().slots[0].freeDoors;
    expect([await free("inbound"), await free("outbound")]).toEqual([1, 1]);
    const book = (direction: string, extra: object = {}) => s.call("POST", "/dock-bookings", { start: at(3, "09:00"), direction, carrier: "X", ...extra });
    const a = await book("inbound"), b = await book("inbound");
    expect([a.statusCode, a.json().door, b.statusCode]).toEqual([201, "D-1", 409]); // the outbound door is not used for a second inbound truck
    expect((await book("outbound")).json().door).toBe("D-2");
    expect((await s.call("POST", "/dock-bookings", { start: at(3, "10:00"), direction: "outbound", carrier: "X", doorId: doors[0].id })).json().error).toBe("door_direction");
    // A public link for outbound only sees outbound doors.
    const out = await s.link({ direction: "outbound" });
    expect((await s.pub("GET", `/${out}/slots?date=${day(3)}`)).json().slots.find((x: { start: string }) => x.start.includes("T09:00")).free).toBe(false);
    expect((await s.pub("GET", `/${out}/slots?date=${day(3)}`)).json().slots.find((x: { start: string }) => x.start.includes("T10:00")).free).toBe(true);
  });
});

describe("alerts and email", () => {
  it("raises a detention alert once when a truck passes its free time, and tells the team", async () => {
    const s = await setup(1);
    await s.call("PUT", "/dock-settings", { ...RULES, notifyEmail: "ops@example.com" });
    const ep = (await ctx.db.query("INSERT INTO automation_endpoints(tenant_id, name, kind, url, secret, inbound_key_hash, events) VALUES ($1,'Hook','generic','https://example.com/h','s','h',$2) RETURNING id", [ctx.world.tenantId, ["dock.detention", "dock.no_show", "dock.booked"]])).rows[0].id;
    const a = (await s.call("POST", "/dock-bookings", { start: at(1, "08:00"), direction: "inbound", carrier: "UPS", plate: "AB1" })).json();
    await ctx.db.query("UPDATE dock_appointments SET start_at = now() - interval '3 hours', end_at = now() - interval '2 hours', status = 'checked_in', checked_in_at = now() - interval '150 minutes' WHERE id = $1", [a.id]);
    const { dockAlerts } = await import("../src/services/dock.js");
    expect(await dockAlerts(ctx.db, ctx.world.tenantId, ctx.world.siteId)).toEqual({ noShows: 0, detentions: 1 });
    expect(await dockAlerts(ctx.db, ctx.world.tenantId, ctx.world.siteId)).toEqual({ noShows: 0, detentions: 0 }); // only once
    const ev = (await ctx.db.query("SELECT event, payload FROM automation_deliveries WHERE endpoint_id = $1", [ep])).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ event: "dock.detention", payload: { number: "DOCK-0001", carrier: "UPS", plate: "AB1", freeMinutes: 120 } });
    expect(ev[0].payload.minutesOnSite).toBeGreaterThanOrEqual(150);
    // The yard shows the truck was flagged; switching the alert off silences it.
    expect((await s.call("GET", "/dock-yard")).json().atGate[0].detentionAlertedAt).toBeTruthy();
    const b = (await s.call("POST", "/dock-bookings", { start: at(1, "09:00"), direction: "inbound", carrier: "GLS" })).json();
    await ctx.db.query("UPDATE dock_appointments SET start_at = now() - interval '6 hours', end_at = now() - interval '5 hours', status = 'checked_in', checked_in_at = now() - interval '200 minutes' WHERE id = $1", [b.id]);
    await s.call("PUT", "/dock-settings", { ...RULES, alertDetention: false });
    expect((await dockAlerts(ctx.db, ctx.world.tenantId, ctx.world.siteId)).detentions).toBe(0);
  });

  it("raises a no-show event when a booking is late past the grace period", async () => {
    const s = await setup(1);
    await ctx.db.query("INSERT INTO automation_endpoints(tenant_id, name, kind, url, secret, inbound_key_hash, events) VALUES ($1,'Hook','generic','https://example.com/h','s','h',$2)", [ctx.world.tenantId, ["dock.no_show"]]);
    const a = (await s.call("POST", "/dock-bookings", { start: at(1, "08:00"), direction: "inbound", carrier: "UPS" })).json();
    await ctx.db.query("UPDATE dock_appointments SET start_at = now() - interval '2 hours', end_at = now() - interval '1 hour' WHERE id = $1", [a.id]);
    const { dockAlertsAll } = await import("../src/services/dock.js");
    expect(await dockAlertsAll(ctx.db)).toBe(1);
    expect(await dockAlertsAll(ctx.db)).toBe(0);
    expect((await ctx.db.query("SELECT event, payload->>'number' AS n FROM automation_deliveries")).rows).toEqual([{ event: "dock.no_show", n: "DOCK-0001" }]);
  });

  it("tells the carrier page whether the confirmation email went out, and the settings page whether mail is set up", async () => {
    const s = await setup(1);
    const token = await s.link();
    const withMail = (await s.pub("POST", `/${token}/book`, { start: at(3, "08:00"), direction: "inbound", contactEmail: "a@b.example" })).json();
    expect(withMail.emailSent).toBe(false); // no RESEND_API_KEY in tests
    const phoneOnly = (await s.pub("POST", `/${token}/book`, { start: at(3, "09:00"), direction: "inbound", contactPhone: "1" })).json();
    expect(phoneOnly.emailSent).toBeNull();
    expect((await s.call("GET", "/dock-settings")).json()).toMatchObject({ mailConfigured: expect.any(Boolean) });
  });

  it("lists appointments by when, status and search", async () => {
    const s = await setup(2);
    const a = (await s.call("POST", "/dock-bookings", { start: at(3, "08:00"), direction: "inbound", carrier: "Acme Freight", plate: "ZZ999ZZ" })).json();
    await s.call("POST", "/dock-bookings", { start: at(4, "08:00"), direction: "outbound", carrier: "Other" });
    await s.call("POST", `/dock-appointments/${a.id}/status`, { status: "cancelled" });
    const list = async (q: string) => (await s.call("GET", `/dock-appointments${q}`)).json().appointments.map((x: { number: string }) => x.number);
    expect(await list("?when=upcoming")).toEqual(["DOCK-0002"]);
    expect(await list("?status=cancelled")).toEqual(["DOCK-0001"]);
    expect(await list("?q=zz999")).toEqual(["DOCK-0001"]);
    expect(await list("?q=acme")).toEqual(["DOCK-0001"]);
    expect(await list("?when=past")).toEqual([]);
  });
});
