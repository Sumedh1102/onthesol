import { describe, expect, it } from "vitest";
import type { Slot } from "./engine";
import { parsePlan, planParam } from "./plan";
import { canStartAt, coveredHours, slotRows } from "./slots";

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

describe("parsePlan", () => {
  it("reads hourly and monthly plans", () => {
    expect(parsePlan("120")).toEqual({ kind: "hourly", duration: 120 });
    expect(parsePlan("12")).toEqual({ kind: "monthly", months: 12 });
    expect(parsePlan("6")).toEqual({ kind: "monthly", months: 6 });
    expect(parsePlan(undefined, "monthly")).toEqual({ kind: "monthly", months: 1 });
    expect(parsePlan("90")).toBeNull();
    expect(parsePlan("2")).toBeNull();
    expect(planParam({ kind: "hourly", duration: 60 })).toBeNull();
    expect(planParam({ kind: "monthly", months: 12 })).toBe("12");
  });
});
