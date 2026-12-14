import { describe, expect, it } from "vitest";
import type { Slot } from "./engine";
import { parsePlan, planParam } from "./plan";
import { canStartAt, coveredHours, longestFreeRun, pickHour, slotRows } from "./slots";

const H = 60;
const CLOSE = 24 * H;

/** One-hour slots 6 AM – midnight, with the given hours in a non-free state. */
function day(taken: Record<number, Slot["state"]> = {}): Slot[] {
  const out: Slot[] = [];
  for (let m = 6 * H; m < CLOSE; m += H) {
    out.push({ startMinute: m, endMinute: m + H, state: taken[m] ?? "AVAILABLE", price: 50_000 });
  }
  return out;
}

describe("slotRows — the unified chronological slot list", () => {
  it("lists every hour from 6 AM to midnight in order", () => {
    const rows = slotRows(day().reverse(), 60, CLOSE);
    expect(rows).toHaveLength(18);
    expect(rows[0]).toMatchObject({ startMinute: 6 * H, endMinute: 7 * H, startable: true });
    expect(rows.at(-1)).toMatchObject({ startMinute: 23 * H, endMinute: 24 * H, startable: true });
    expect(rows.map((r) => r.startMinute)).toEqual([...rows.map((r) => r.startMinute)].sort((a, b) => a - b));
  });

  it("2 hours: the last start is 10 PM; 11 PM would run past midnight", () => {
    const rows = slotRows(day(), 120, CLOSE);
    expect(rows.find((r) => r.startMinute === 22 * H)?.startable).toBe(true);
    expect(rows.find((r) => r.startMinute === 23 * H)).toMatchObject({ startable: false, blockedBy: "PAST_CLOSING" });
  });

  it("2 hours: a free hour followed by a taken one can't start", () => {
    // 1 – 3 PM booked → 12 PM can't start a 2-hour booking, 3 PM can.
    const rows = slotRows(day({ [13 * H]: "BOOKED", [14 * H]: "BOOKED" }), 120, CLOSE);
    expect(rows.find((r) => r.startMinute === 12 * H)).toMatchObject({ startable: false, blockedBy: "NEXT_TAKEN" });
    expect(rows.find((r) => r.startMinute === 13 * H)).toMatchObject({ startable: false, label: "Booked" });
    expect(rows.find((r) => r.startMinute === 14 * H)?.startable).toBe(false);
    expect(rows.find((r) => r.startMinute === 15 * H)?.startable).toBe(true);
    expect(canStartAt(rows, 14 * H)).toBe(false);
    expect(canStartAt(rows, 15 * H)).toBe(true);
  });

  it("labels each state", () => {
    const rows = slotRows(day({ [7 * H]: "HELD", [8 * H]: "BLOCKED", [6 * H]: "PAST" }), 60, CLOSE);
    expect(rows.slice(0, 3).map((r) => r.label)).toEqual(["Past", "On hold", "Closed"]);
  });

  it("covers both hours of a 2-hour booking", () => {
    expect(coveredHours(13 * H, 120)).toEqual([13 * H, 14 * H]);
    expect(coveredHours(null, 120)).toEqual([]);
  });
});

describe("multi-slot bookings — only start times with enough consecutive free hours", () => {
  it("3 slots: 9 AM starts 9 AM – 12 PM, covering all three hours", () => {
    const rows = slotRows(day(), 180, CLOSE);
    expect(canStartAt(rows, 9 * H)).toBe(true);
    expect(coveredHours(9 * H, 180)).toEqual([9 * H, 10 * H, 11 * H]);
    // The last 3-slot start is 9 PM; 10 PM and 11 PM would run past midnight.
    expect(canStartAt(rows, 21 * H)).toBe(true);
    expect(rows.find((r) => r.startMinute === 22 * H)).toMatchObject({ startable: false, blockedBy: "PAST_CLOSING" });
  });

  it("3 slots: a booked or closed hour anywhere in the run blocks the start", () => {
    const rows = slotRows(day({ [11 * H]: "BOOKED", [16 * H]: "BLOCKED" }), 180, CLOSE);
    expect(canStartAt(rows, 9 * H)).toBe(false); // 9–12 crosses 11 AM
    expect(canStartAt(rows, 10 * H)).toBe(false);
    expect(canStartAt(rows, 12 * H)).toBe(true); // 12–3 PM
    expect(canStartAt(rows, 13 * H)).toBe(true); // 1–4 PM
    expect(canStartAt(rows, 14 * H)).toBe(false); // crosses the 4 PM closure
    expect(canStartAt(rows, 17 * H)).toBe(true);
  });

  it("changing the slot count changes the startable times", () => {
    const taken = day({ [12 * H]: "BOOKED" });
    const count = (d: number) => slotRows(taken, d, CLOSE).filter((r) => r.startable).length;
    expect([60, 120, 180, 240].map(count)).toEqual([17, 15, 13, 11]);
  });

  it("longestFreeRun: the most consecutive free hours (the stepper's maximum)", () => {
    expect(longestFreeRun(day(), CLOSE)).toBe(18);
    expect(longestFreeRun(day({ [12 * H]: "BOOKED" }), CLOSE)).toBe(11); // 1 PM – midnight
    expect(longestFreeRun(day({ [9 * H]: "HELD", [15 * H]: "BOOKED", [20 * H]: "MAINTENANCE" }), CLOSE)).toBe(5);
    const allTaken = Object.fromEntries(day().map((s) => [s.startMinute, "BOOKED" as const]));
    expect(longestFreeRun(day(allTaken), CLOSE)).toBe(0);
    // Past hours don't count.
    expect(longestFreeRun(day({ [6 * H]: "PAST", [7 * H]: "PAST", [22 * H]: "BOOKED" }), CLOSE)).toBe(14);
  });
});

describe("parsePlan", () => {
  it("reads hourly and monthly plans", () => {
    expect(parsePlan("120")).toEqual({ kind: "hourly", duration: 120 });
    expect(parsePlan("12")).toEqual({ kind: "monthly", months: 12 });
    expect(parsePlan("6")).toEqual({ kind: "monthly", months: 6 });
    expect(parsePlan(undefined, "monthly")).toEqual({ kind: "monthly", months: 1 });
    expect(parsePlan("180")).toEqual({ kind: "hourly", duration: 180 });
    expect(parsePlan("90")).toBeNull();
    expect(parsePlan("2")).toBeNull();
    expect(planParam({ kind: "hourly", duration: 60 })).toBeNull();
    expect(planParam({ kind: "monthly", months: 12 })).toBe("12");
  });
});

describe("pickHour — choosing hours by clicking them", () => {
  const rows = slotRows(day({ [12 * H]: "BOOKED" }), 60, CLOSE);
  const MAX = 18;

  it("selects, extends and shortens one unbroken run of free hours", () => {
    let sel = pickHour(rows, null, 9 * H, MAX);
    expect(sel).toEqual({ start: 9 * H, slots: 1 });
    sel = pickHour(rows, sel, 10 * H, MAX);
    expect(sel).toEqual({ start: 9 * H, slots: 2 });
    sel = pickHour(rows, sel, 7 * H, MAX); // fills 8 AM in between
    expect(sel).toEqual({ start: 7 * H, slots: 4 });
    sel = pickHour(rows, sel, 7 * H, MAX); // first hour removed
    expect(sel).toEqual({ start: 8 * H, slots: 3 });
    sel = pickHour(rows, sel, 10 * H, MAX); // last hour removed
    expect(sel).toEqual({ start: 8 * H, slots: 2 });
    sel = pickHour(rows, { start: 6 * H, slots: 5 }, 8 * H, MAX); // middle: ends there
    expect(sel).toEqual({ start: 6 * H, slots: 3 });
    expect(pickHour(rows, { start: 9 * H, slots: 1 }, 9 * H, MAX)).toBeNull();
  });

  it("never spans a taken hour or exceeds the maximum; taken hours do nothing", () => {
    expect(pickHour(rows, { start: 10 * H, slots: 1 }, 14 * H, MAX)).toEqual({ start: 14 * H, slots: 1 }); // noon is booked
    expect(pickHour(rows, { start: 10 * H, slots: 1 }, 12 * H, MAX)).toEqual({ start: 10 * H, slots: 1 });
    expect(pickHour(rows, null, 12 * H, MAX)).toBeNull();
    expect(pickHour(rows, { start: 13 * H, slots: 1 }, 15 * H, 2)).toEqual({ start: 15 * H, slots: 1 });
  });
});
